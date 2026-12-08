"""
Dynamic 2D Bento Grid Calculator & Occupancy Packer (Dual-Mode `bento_2d`).

Computes adaptive 2D cell grids (`cols x rows`) around the central 3D globe
directly from measured viewport pixel budgets (`u_geometry`) and packs
multi-size widgets (`1x1`, `2x1`, `2x2`, `2x3`, `3x2`, `4x2`, etc.) into
collision-free grid coordinates without any task-specific hardcoding.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from harness.bento_catalog import BENTO_WIDGET_CATALOG, parse_size


def compute_bento_grid(
    u_geometry: Optional[Dict[str, Any]],
    u_layout: str,
) -> Dict[str, Dict[str, Any]]:
    """
    Derive the 2D Bento cell grid dimensions for `left`, `right`, and `bottom`
    from live DOM pixel geometry and corner ownership (`u_layout`).
    """
    from harness.dashboard_schema import compute_u_arm_dimensions

    g = dict(u_geometry or {})
    # Give Bento wings up to 360px / bottom 256px when geometry defaults aren't supplied
    if "left_w" not in g:
        g["left_w"] = 350
    if "right_w" not in g:
        g["right_w"] = 350
    if "bottom_h" not in g:
        g["bottom_h"] = 250

    arms = compute_u_arm_dimensions(g, u_layout)  # type: ignore[arg-type]
    grid: Dict[str, Dict[str, Any]] = {}

    for side_name in ("left", "right"):
        arm = arms[side_name]
        arm_w = max(280, int(arm["width_px"]))
        arm_h = max(0, int(arm["height_px"]))
        gap = max(6, int(arm["gap_px"]))
        cols = 2
        cell_w = max(135, (arm_w - gap * (cols - 1)) // cols)

        target_row_h = 120
        rows = (
            max(2, min(6, (arm_h + gap) // (target_row_h + gap)))
            if arm_h >= 220
            else (1 if arm_h >= 110 else 0)
        )
        cell_h = max(106, (arm_h - gap * max(0, rows - 1)) // rows) if rows >= 1 else 0
        grid[side_name] = {
            "side": side_name,
            "cols": cols,
            "rows": rows,
            "width_px": arm_w,
            "height_px": arm_h,
            "gap_px": gap,
            "cell_w": cell_w,
            "cell_h": cell_h,
            "scrollable": False,
        }

    b_arm = arms["bottom"]
    b_w = max(320, int(b_arm["width_px"]))
    b_h = max(200, int(b_arm["height_px"]))
    b_gap = max(6, int(b_arm["gap_px"]))
    b_rows = 2
    target_col_w = 148
    b_cols = max(4, min(10, (b_w + b_gap) // (target_col_w + b_gap)))
    b_cell_w = max(115, (b_w - b_gap * (b_cols - 1)) // b_cols)
    b_cell_h = max(96, (b_h - b_gap * (b_rows - 1)) // b_rows)

    grid["bottom"] = {
        "side": "bottom",
        "cols": b_cols,
        "rows": b_rows,
        "width_px": b_w,
        "height_px": b_h,
        "gap_px": b_gap,
        "cell_w": b_cell_w,
        "cell_h": b_cell_h,
        "scrollable": False,
    }
    return grid


def _resolve_widget_size(
    w: Any,
    arm_grid: Dict[str, Any],
    repair_minor_issues: bool,
) -> Tuple[str, int, int, Optional[str]]:
    """Validate and resolve a widget's `(size, w_cols, h_rows)` for its arm."""
    cat = BENTO_WIDGET_CATALOG.get(w.widget_type) or {}
    supported: List[str] = list(cat.get("supported_sizes") or ["2x2"])
    default_sz: str = str(cat.get("default_size") or supported[0])
    arm_cols = int(arm_grid["cols"])
    arm_rows = int(arm_grid["rows"])
    scrollable = bool(arm_grid.get("scrollable"))

    raw_size = getattr(w, "size", None)
    parsed = parse_size(raw_size)
    err: Optional[str] = None

    if parsed is None or (raw_size or "").strip().lower() not in supported:
        if raw_size and not repair_minor_issues:
            err = (
                f"Widget '{w.id}' ({w.widget_type}) requested size '{raw_size}', "
                f"which is not in supported_sizes {supported}."
            )
        # Pick best fitting supported size for this arm
        chosen = default_sz
        c_parsed = parse_size(chosen) or (2, 2)
        if c_parsed[0] > arm_cols or (not scrollable and c_parsed[1] > arm_rows):
            fit = next(
                (
                    s
                    for s in supported
                    if (ps := parse_size(s)) is not None
                    and ps[0] <= arm_cols
                    and (scrollable or ps[1] <= arm_rows)
                ),
                None,
            )
            if fit:
                chosen = fit
                c_parsed = parse_size(fit) or (min(arm_cols, c_parsed[0]), min(arm_rows, c_parsed[1]))
        return chosen, c_parsed[0], c_parsed[1], err

    w_cols, h_rows = parsed
    if w_cols > arm_cols or (not scrollable and h_rows > arm_rows):
        if not repair_minor_issues:
            err = (
                f"Widget '{w.id}' ({w.widget_type}) size '{raw_size}' exceeds "
                f"side '{arm_grid['side']}' grid capacity ({arm_cols}x{arm_rows}). "
                f"Pick a supported size that fits {arm_cols} cols x {arm_rows} rows."
            )
        fit = next(
            (
                s
                for s in supported
                if (ps := parse_size(s)) is not None
                and ps[0] <= arm_cols
                and (scrollable or ps[1] <= arm_rows)
            ),
            None,
        )
        if fit:
            ps = parse_size(fit) or (min(arm_cols, w_cols), min(arm_rows, h_rows))
            return fit, ps[0], ps[1], err
        return (
            f"{min(arm_cols, w_cols)}x{min(arm_rows, h_rows)}",
            min(arm_cols, w_cols),
            min(arm_rows, h_rows),
            err,
        )

    return (raw_size or default_sz).strip().lower(), w_cols, h_rows, None


def pack_bento_arm(
    widgets: List[Any],
    arm_grid: Dict[str, Any],
    repair_minor_issues: bool = False,
) -> Tuple[List[Dict[str, Any]], int, int, List[str]]:
    """
    Pack widgets onto a single arm's 2D Bento cell grid using first-fit occupancy.
    Updates `grid_col`, `grid_row`, `cell_w`, `cell_h`, `size`, `allocated_width_px`,
    and `allocated_height_px` on every widget, and returns:
    `(placements, effective_cols, effective_rows, geom_errors)`.
    """
    side_name = str(arm_grid["side"])
    cols = int(arm_grid["cols"])
    base_rows = int(arm_grid["rows"])
    arm_w = int(arm_grid["width_px"])
    arm_h = int(arm_grid["height_px"])
    cell_w = int(arm_grid["cell_w"])
    cell_h = int(arm_grid["cell_h"])
    gap = int(arm_grid["gap_px"])
    scrollable = bool(arm_grid.get("scrollable"))

    if base_rows <= 0:
        errs = [
            f"Widget '{w.id}' ({w.widget_type}) cannot fit on side '{side_name}' (0 available rows). Move to another side."
            for w in widgets
        ]
        return [], cols, 0, errs

    max_scan_rows = base_rows + 6 if scrollable else base_rows
    occupied: List[List[bool]] = [[False] * cols for _ in range(max_scan_rows)]
    placements: List[Dict[str, Any]] = []
    geom_errors: List[str] = []
    max_col_extent = 0
    max_row_extent = 0

    for idx, w in enumerate(widgets):
        cat = BENTO_WIDGET_CATALOG.get(w.widget_type) or {}
        min_w = int(cat.get("min_w") or 150)
        min_h = int(cat.get("min_h") or 104)
        w.min_height_px = min_h

        sz, w_cols, h_rows, size_err = _resolve_widget_size(w, arm_grid, repair_minor_issues)
        if size_err:
            geom_errors.append(size_err)

        w.size = sz
        w.cell_w = w_cols
        w.cell_h = h_rows
        w.col_span = w_cols
        w.row_span = h_rows
        w.order = idx
        w.span = w_cols * h_rows

        placed_col: Optional[int] = None
        placed_row: Optional[int] = None
        row_limit = max_scan_rows if scrollable else base_rows

        for r in range(0, row_limit - h_rows + 1):
            for c in range(0, cols - w_cols + 1):
                fits = True
                for rr in range(r, r + h_rows):
                    for cc in range(c, c + w_cols):
                        if occupied[rr][cc]:
                            fits = False
                            break
                    if not fits:
                        break
                if fits:
                    placed_col = c
                    placed_row = r
                    for rr in range(r, r + h_rows):
                        for cc in range(c, c + w_cols):
                            occupied[rr][cc] = True
                    break
            if placed_col is not None:
                break

        if placed_col is None or placed_row is None:
            geom_errors.append(
                f"Widget '{w.id}' ({w.widget_type}, size={sz}) could not fit inside "
                f"side '{side_name}' ({cols} cols x {base_rows} rows). Move it to another side or shrink/reduce widgets."
            )
            # Non-scrollable arms have a strict row budget: never emit overflow placements.
            continue

        # 1-based CSS grid tracks
        grid_col = placed_col + 1
        grid_row = placed_row + 1
        max_col_extent = max(max_col_extent, placed_col + w_cols)
        max_row_extent = max(max_row_extent, placed_row + h_rows)

        if scrollable and (placed_row + h_rows) > (base_rows + 2) and not repair_minor_issues:
            geom_errors.append(
                f"Side '{side_name}' overflows height budget ({placed_row + h_rows} rows > {base_rows + 2} max rows). "
                f"Move a widget like '{w.id}' to 'bottom' or another side."
            )

        alloc_w = w_cols * cell_w + max(0, w_cols - 1) * gap
        alloc_h = h_rows * cell_h + max(0, h_rows - 1) * gap
        w.grid_col = grid_col
        w.grid_row = grid_row
        w.allocated_width_px = alloc_w
        w.allocated_height_px = alloc_h
        w.height_tier = "lg" if h_rows >= 3 else ("sm" if h_rows == 1 else "md")

        supported_list: List[str] = list(cat.get("supported_sizes") or [])
        fitting_alts = [
            s
            for s in supported_list
            if (ps := parse_size(s)) is not None
            and ps[0] <= cols
            and (scrollable or ps[1] <= base_rows)
            and s != sz
        ]
        if alloc_w < (min_w - 12):
            hint = f"Use one of {fitting_alts} or move to another side." if fitting_alts else "Move to a wider side."
            geom_errors.append(
                f"Widget '{w.id}' ({w.widget_type}, size={sz}) on '{side_name}' gets {alloc_w}px width, "
                f"below its minimum {min_w}px. {hint}"
            )
        if alloc_h < (min_h - 12):
            hint = f"Use one of {fitting_alts} or move to a taller side." if fitting_alts else "Move to a taller side."
            geom_errors.append(
                f"Widget '{w.id}' ({w.widget_type}, size={sz}) on '{side_name}' gets {alloc_h}px height, "
                f"below its minimum {min_h}px. {hint}"
            )

        placements.append({
            "id": w.id,
            "widgetType": w.widget_type,
            "size": sz,
            "gridCol": grid_col,
            "gridRow": grid_row,
            "cellW": w_cols,
            "cellH": h_rows,
            "allocatedW": alloc_w,
            "allocatedH": alloc_h,
        })

    # Tighten grid tracks to occupied extent so cards stretch to fill 100% of available arm space
    eff_cols = max(1, max_col_extent) if side_name == "bottom" and placements else cols
    eff_rows = max(1, max_row_extent) if placements else base_rows
    if repair_minor_issues and placements:
        _fill_arm_dead_space(widgets, placements, eff_cols, eff_rows, arm_w, arm_h, gap)
    return placements, eff_cols, eff_rows, geom_errors


def _fill_arm_dead_space(
    widgets: List[Any],
    placements: List[Dict[str, Any]],
    eff_cols: int,
    eff_rows: int,
    arm_w: int,
    arm_h: int,
    gap: int,
) -> None:
    """
    Greedily expand placed widgets into any unclaimed trailing or adjacent cells
    inside `(eff_cols x eff_rows)` so Bento arms never show empty dead voids.
    Updates `placements` and matching `widgets` with stretched spans & pixels.
    """
    if eff_cols <= 0 or eff_rows <= 0 or not placements:
        return
    occ = [[False] * eff_cols for _ in range(eff_rows)]
    for p in placements:
        c0 = max(0, int(p["gridCol"]) - 1)
        r0 = max(0, int(p["gridRow"]) - 1)
        cw = int(p["cellW"])
        rh = int(p["cellH"])
        for rr in range(r0, min(eff_rows, r0 + rh)):
            for cc in range(c0, min(eff_cols, c0 + cw)):
                occ[rr][cc] = True

    for p in placements:
        c0 = int(p["gridCol"]) - 1
        r0 = int(p["gridRow"]) - 1
        cw = int(p["cellW"])
        rh = int(p["cellH"])
        # Expand rightward as far as all rows covered by this card are empty
        while c0 + cw < eff_cols and all(not occ[rr][c0 + cw] for rr in range(r0, min(eff_rows, r0 + rh))):
            for rr in range(r0, min(eff_rows, r0 + rh)):
                occ[rr][c0 + cw] = True
            cw += 1
        # Expand downward as far as all cols covered by this card are empty
        while r0 + rh < eff_rows and all(not occ[r0 + rh][cc] for cc in range(c0, min(eff_cols, c0 + cw))):
            for cc in range(c0, min(eff_cols, c0 + cw)):
                occ[r0 + rh][cc] = True
            rh += 1
        p["cellW"] = cw
        p["cellH"] = rh
        p["size"] = f"{cw}x{rh}"

    actual_cell_w = max(80, (arm_w - gap * max(0, eff_cols - 1)) // eff_cols)
    actual_cell_h = max(80, (arm_h - gap * max(0, eff_rows - 1)) // eff_rows)
    w_by_id = {w.id: w for w in widgets}
    for p in placements:
        cw = int(p["cellW"])
        rh = int(p["cellH"])
        aw = cw * actual_cell_w + max(0, cw - 1) * gap
        ah = rh * actual_cell_h + max(0, rh - 1) * gap
        p["allocatedW"] = aw
        p["allocatedH"] = ah
        w = w_by_id.get(p["id"])
        if w is not None:
            w.cell_w = cw
            w.cell_h = rh
            w.col_span = cw
            w.row_span = rh
            w.size = p["size"]
            w.allocated_width_px = aw
            w.allocated_height_px = ah
            w.height_tier = "lg" if rh >= 3 else ("sm" if rh == 1 else "md")


def _pick_size_for_arm(widget: Any, arm_grid: Dict[str, Any]) -> Optional[str]:
    """Pick a supported size for `widget` that fits strictly inside `arm_grid` (cols x rows)."""
    cat = BENTO_WIDGET_CATALOG.get(widget.widget_type) or {}
    supported: List[str] = list(cat.get("supported_sizes") or ["2x2"])
    cols = int(arm_grid["cols"])
    rows = int(arm_grid["rows"])
    if rows <= 0 or cols <= 0:
        return None
    cell_w = int(arm_grid["cell_w"])
    cell_h = int(arm_grid["cell_h"])
    gap = int(arm_grid["gap_px"])
    min_w = int(cat.get("min_w") or 150)
    min_h = int(cat.get("min_h") or 104)

    cur_parsed = parse_size(getattr(widget, "size", None)) or (2, 2)
    candidates: List[Tuple[int, str]] = []
    for s in supported:
        ps = parse_size(s)
        if not ps or ps[0] > cols or ps[1] > rows:
            continue
        aw = ps[0] * cell_w + max(0, ps[0] - 1) * gap
        ah = ps[1] * cell_h + max(0, ps[1] - 1) * gap
        fits_min = aw >= (min_w - 12) and ah >= (min_h - 12)
        score = (0 if fits_min else 100) + abs(ps[1] - cur_parsed[1]) * 3 - ps[0]
        candidates.append((score, s))

    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0])
    return candidates[0][1]


def rebalance_bento_plan(
    plan: Any,
    u_geometry: Optional[Dict[str, Any]] = None,
) -> Any:
    """
    Generically rebalance a Bento plan during repair/compilation for strict zero-scroll fit:
    1. Relocate any widgets that overflow ANY non-scrollable arm (`bottom`, `left`, `right`)
       onto another arm that has real free `(cols x rows)` room.
    2. If any arm (`left`, `right`, `bottom`) with >= 200px height is empty while another arm
       holds >= 2 widgets, move a non-tool widget over to balance all 3 arms.
    3. Drop any leftover overflow widget that cannot fit into ANY arm's strict non-scrollable grid,
       then re-pack and stretch all placed widgets to fill 100% of available cells.
    """
    bento_grid = compute_bento_grid(u_geometry, plan.u_layout)

    def _side_widgets(side: str) -> List[Any]:
        return sorted([w for w in plan.widgets if w.side == side], key=lambda w: w.order)

    def _try_move(w: Any, target_side: str) -> bool:
        if getattr(w, "widget_type", "") == "ToolWorkbench" and target_side == "bottom":
            return False
        t_grid = bento_grid[target_side]
        if int(t_grid.get("height_px") or 0) < 160 or int(t_grid.get("rows") or 0) <= 0:
            return False
        new_sz = _pick_size_for_arm(w, t_grid)
        if not new_sz:
            return False
        existing = _side_widgets(target_side)
        orig_side, orig_size, orig_order = w.side, w.size, w.order
        w.side = target_side
        w.size = new_sz
        w.order = max((int(x.order) for x in existing), default=-1) + 1
        # Verify the widget actually packs cleanly inside target arm without overflow
        trial = existing + [w]
        t_places, _, _, _ = pack_bento_arm(trial, t_grid, repair_minor_issues=False)
        if any(p["id"] == w.id for p in t_places):
            return True
        w.side, w.size, w.order = orig_side, orig_size, orig_order
        return False

    # 1. Collect all widgets that do not fit inside their assigned non-scrollable arm
    overflow_widgets: List[Any] = []
    for side_name in ("bottom", "left", "right"):
        s_widgets = _side_widgets(side_name)
        if not s_widgets:
            continue
        s_places, _, _, _ = pack_bento_arm(s_widgets, bento_grid[side_name], repair_minor_issues=False)
        placed_ids = {p["id"] for p in s_places}
        for w in s_widgets:
            if w.id not in placed_ids:
                overflow_widgets.append(w)

    dropped_ids: set[str] = set()
    for w in overflow_widgets:
        # Try lighter/other sides first
        other_sides = [s for s in ("right", "left", "bottom") if s != w.side]
        other_sides.sort(key=lambda s: (len(_side_widgets(s)), 0 if s == "right" else 1))
        moved = False
        for target_side in other_sides:
            if _try_move(w, target_side):
                moved = True
                break
        if not moved:
            dropped_ids.add(w.id)

    if dropped_ids:
        plan.widgets = [w for w in plan.widgets if w.id not in dropped_ids]

    def _is_multi_row(w: Any) -> bool:
        ps = parse_size(getattr(w, "size", None)) or (1, 1)
        return ps[1] >= 2 or int(getattr(w, "cell_h", 1) or 1) >= 2

    # 2. Populate any empty arm (with height >= 200px) if another arm has >= 2 widgets.
    # Prefer moving a multi-row chart from a donor that retains >= 1 multi-row chart (or bottom)
    # so tall side wings never end up holding only a solitary 1-row KPI tile.
    for dst_side in ("right", "bottom", "left"):
        if _side_widgets(dst_side):
            continue
        dst_grid = bento_grid[dst_side]
        if int(dst_grid.get("height_px") or 0) < 200:
            continue
        dst_wants_chart = int(dst_grid.get("rows") or 0) >= 2
        candidates: List[Tuple[int, int, Any]] = []
        for src_side in ("bottom", "left", "right"):
            if src_side == dst_side:
                continue
            src_ws = _side_widgets(src_side)
            if len(src_ws) < 2:
                continue
            multi_count = sum(1 for x in src_ws if _is_multi_row(x))
            for rev_idx, w in enumerate(reversed(src_ws)):
                if getattr(w, "widget_type", "") == "ToolWorkbench":
                    continue
                is_mr = _is_multi_row(w)
                if dst_wants_chart and is_mr and multi_count >= 2:
                    prio = 0
                elif dst_wants_chart and is_mr:
                    prio = 1
                else:
                    prio = 2
                # Prefer bottom/fuller donors cleanly on ties
                side_tie = 0 if src_side == "bottom" else (1 if src_side == "left" else 2)
                candidates.append((prio * 100 - len(src_ws) * 5 + side_tie, rev_idx, w))
        candidates.sort(key=lambda item: (item[0], item[1]))
        for _, _, cand in candidates:
            if _try_move(cand, dst_side):
                break

    # 2b. Prevent tall side wings (>= 360px) from holding ONLY 1-row compact tiles.
    # Move a multi-row non-tool chart from bottom (when it has >= 2 widgets) or the opposite wing
    # (when it has >= 2 multi-row widgets) so KPI tiles stay compact instead of stretching vertically.
    for wing_side in ("left", "right"):
        if int(bento_grid[wing_side].get("height_px") or 0) < 280:
            continue
        wing_ws = _side_widgets(wing_side)
        if not wing_ws or any(_is_multi_row(w) for w in wing_ws):
            continue
        other_wing = "right" if wing_side == "left" else "left"
        chart_donors: List[Any] = []
        bottom_ws = _side_widgets("bottom")
        if len(bottom_ws) >= 2:
            chart_donors.extend(
                w for w in reversed(bottom_ws)
                if _is_multi_row(w) and getattr(w, "widget_type", "") != "ToolWorkbench"
            )
        other_ws = _side_widgets(other_wing)
        if sum(1 for w in other_ws if _is_multi_row(w)) >= 2:
            chart_donors.extend(
                w for w in reversed(other_ws)
                if _is_multi_row(w) and getattr(w, "widget_type", "") != "ToolWorkbench"
            )
        for cand in chart_donors:
            if _try_move(cand, wing_side):
                break

    # 3. Normalize orders and run strict pack + dead-space expansion on all 3 arms
    for side_name in ("left", "right", "bottom"):
        s_widgets = _side_widgets(side_name)
        for idx, w in enumerate(s_widgets):
            w.order = idx
        if s_widgets:
            pack_bento_arm(s_widgets, bento_grid[side_name], repair_minor_issues=True)

    return plan
