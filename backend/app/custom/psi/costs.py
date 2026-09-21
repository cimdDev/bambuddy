"""What a print costs, as the cards show it.

The figure is the one the PSI accounting adds up: the material cost of print
runs (``print_log_entries.cost``). Energy and printer wear are upstream's own
figures and stay where upstream shows them (the archive card); mixing them in
here would make a card disagree with the accounting it feeds.

Per record:

* **Archive**: the sum over its runs (with their count), or, while it prints or
  before any run was recorded, the archive's own one-print cost as an estimate.
* **Queue item**: once it has run, the sum over its own runs. While it prints,
  its archive's one-print cost (estimate). Before that, upstream's
  ``estimated_cost`` (set when billing is on), else its archive's one-print
  cost, else its library file's estimate.
* **Library file** (printable only): the slicer's grams at the price of the
  file's material (PSI material price when the file uses one material that has
  one), else at upstream's ``default_filament_cost``. Always an estimate.

``None`` means nothing to show. Read-only: nothing here writes.
"""

from collections.abc import Iterable

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.custom.psi.material_prices import normalize
from backend.app.custom.psi.tables import material_prices, runs

#: Queue statuses after which the item's own runs are the truth.
FINISHED_QUEUE_STATUSES = {"completed", "failed", "cancelled", "aborted", "skipped"}


def _cost(amount: float | None, *, estimate: bool, runs: int = 0) -> dict | None:
    if amount is None:
        return None
    return {"amount": round(float(amount), 2), "estimate": estimate, "runs": runs}


async def _run_sums(db: AsyncSession, column, ids: Iterable[int]) -> dict[int, tuple[int, int, float]]:
    """``{id: (runs, runs with a cost, summed cost)}`` grouped by ``column``."""
    ids = [i for i in ids if i is not None]
    if not ids:
        return {}
    stmt = (
        select(column, func.count(), func.count(runs.c.cost), func.coalesce(func.sum(runs.c.cost), 0.0))
        .where(column.in_(ids))
        .group_by(column)
    )
    return {row[0]: (row[1], row[2], float(row[3])) for row in (await db.execute(stmt)).all()}


def _from_runs(sums: tuple[int, int, float] | None) -> dict | None:
    if not sums or sums[1] == 0:
        return None
    count, _, total = sums
    return _cost(total, estimate=False, runs=count)


def file_material(metadata: dict | None) -> str | None:
    """The file's one material, or ``None`` for none or several."""
    raw = (metadata or {}).get("filament_type")
    if not isinstance(raw, str):
        return None
    kinds = {normalize(part) for part in raw.split(",") if part.strip()}
    return kinds.pop() if len(kinds) == 1 else None


def file_grams(metadata: dict | None) -> float | None:
    try:
        grams = float((metadata or {}).get("filament_used_grams") or 0)
    except (TypeError, ValueError):
        return None
    return grams if grams > 0 else None


async def _library_estimates(db: AsyncSession, library_rows: dict) -> dict[int, dict | None]:
    grams = {lib_id: file_grams(row.file_metadata) for lib_id, row in library_rows.items()}
    if not any(grams.values()):
        return {}
    materials = {lib_id: file_material(library_rows[lib_id].file_metadata) for lib_id in grams}
    wanted = {m for m in materials.values() if m}
    prices = {}
    if wanted:
        stmt = select(material_prices.c.material, material_prices.c.cost_per_kg).where(
            material_prices.c.material.in_(wanted)
        )
        prices = {row[0]: row[1] for row in (await db.execute(stmt)).all()}
    # Upstream's fallback price, read the way upstream reads it.
    from backend.app.services.print_cost_estimate import default_cost_per_kg

    default = await default_cost_per_kg(db)
    out: dict[int, dict | None] = {}
    for lib_id, g in grams.items():
        if g is None:
            continue
        per_kg = prices.get(materials[lib_id]) or default
        out[lib_id] = _cost(g / 1000.0 * per_kg, estimate=True)
    return out


async def load_costs(
    db: AsyncSession, *, archive_rows: dict, queue_rows: dict, library_rows: dict
) -> tuple[dict, dict, dict]:
    """``(archive costs, queue costs, library costs)`` keyed by record id."""
    by_archive = await _run_sums(db, runs.c.archive_id, archive_rows)
    finished = [qid for qid, row in queue_rows.items() if row.status in FINISHED_QUEUE_STATUSES]
    by_queue = await _run_sums(db, runs.c.queue_item_id, finished)
    library = await _library_estimates(db, library_rows)

    def one_print(arc) -> dict | None:
        return _cost(arc.cost, estimate=True) if arc is not None else None

    archive_costs: dict[int, dict | None] = {}
    for arc_id, arc in archive_rows.items():
        if arc.status == "printing":
            archive_costs[arc_id] = one_print(arc)
        else:
            archive_costs[arc_id] = _from_runs(by_archive.get(arc_id)) or one_print(arc)

    queue_costs: dict[int, dict | None] = {}
    for qid, row in queue_rows.items():
        arc = archive_rows.get(row.archive_id)
        if row.status in FINISHED_QUEUE_STATUSES:
            queue_costs[qid] = _from_runs(by_queue.get(qid))
        elif row.status == "printing":
            queue_costs[qid] = one_print(arc) or _cost(row.estimated_cost, estimate=True)
        else:
            queue_costs[qid] = (
                _cost(row.estimated_cost, estimate=True)
                or one_print(arc)
                or library.get(row.library_file_id)
            )
    return archive_costs, queue_costs, library
