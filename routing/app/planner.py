import numpy as np
import copy
from typing import Any, Literal

from app.routing import create_gpx, brouter_parallel, PROFILES, DEFAULT_PROFILE
from app.utils.spurs import build_with_spurs
from app.utils.utils import calculate_route_profile, t_din33466

W_L = 0.0
W_H = 0.25
W_J = 0.05
GAMMA = 0.0
DETOUR_W = 0.10
MIN_STAGE_FRAC = 0.4
MIN_DAY_H = 4.0
MAX_DAY_H = 16.0
# day-time windows relative to the target day: first strict (equal days), then the old loose one
STAGE_WINDOWS = ((0.8, 1.2), (0.75, 1.25), (0.7, 1.3), (0.6, 1.4), (MIN_STAGE_FRAC, None))
U_MIN = 300.0

def _route_pair(a, b, profile: str = DEFAULT_PROFILE) -> np.ndarray:
    """One short brouter request."""
    fc = brouter_parallel([list(a), list(b)], profile=profile)
    coords = fc["features"][0]["geometry"]["coordinates"]
    return np.array([[c[0], c[1], c[2] if len(c) > 2 else np.nan] for c in coords], dtype=float)

def build_stage_matrix(lengths: np.ndarray, ups: np.ndarray, downs: np.ndarray, db_lodgings: list[dict], tmax: float,
                       beta: float, level: Literal["b", "i", "a"] = "i", lmax=None, hmax=None, tmin=0.0, thi=None):
    """
    Builds a matrix of possible hiking stages between route points
    and available lodgings.

    Args:
        lengths: Cumulative route distances in meters.
        ups: Cumulative elevation gains in meters.
        downs: Cumulative elevation losses in meters.
        db_lodgings: List of available lodging dictionaries.
        tmax: Maximum allowed stage duration in hours.
        beta: Relative safety margin applied to estimated stage times.
        level: Hiking speed profile: b - beginner, i - intermediate,
            a - advanced (default).

    Returns:
        tuple:
            - names: Array of candidate point names.
            - idx: Array of indices mapping candidates to route positions.
            - T: Matrix of estimated stage times in hours.
            - dL: Matrix of stage distances in meters.
            - lod_idx: Array mapping candidate points to their lodging indices.
    """
    route_m = np.array([l["route_km"] * 1000 for l in db_lodgings])
    detour_m = np.array([l["distance_m"] for l in db_lodgings])

    pos = np.clip(np.searchsorted(lengths, route_m), 1, len(lengths) - 1)
    left_closer = (route_m - lengths[pos - 1]) < (lengths[pos] - route_m)
    idx_lod = np.where(left_closer, pos - 1, pos)

    idx = np.concatenate([[0], idx_lod, [len(lengths) - 1]])
    detour = np.concatenate([[0.0], detour_m, [0.0]])
    names = np.array(["S"] + [f"D{i}" for i in range(len(db_lodgings))] + ["M"])

    order = np.argsort(lengths[idx], kind="stable")
    idx, detour, names = idx[order], detour[order], names[order]

    L, U, D = lengths[idx], ups[idx], downs[idx]

    dL = (L[None, :] - L[:, None] + detour[:, None] + detour[None, :])
    dH_up = U[None, :] - U[:, None]
    dH_down = D[None, :] - D[:, None]

    mask = L[None, :] > L[:, None]
    T = np.full(dL.shape, np.inf)
    T[mask] = t_din33466(dL[mask], dH_up[mask], dH_down[mask], level)
    T[T * (1.0 + beta) > tmax] = np.inf
    lod_idx = np.array([-1] + list(range(len(db_lodgings))) + [-1])[order]
    if lmax: T[dL > lmax] = np.inf
    if hmax: T[dH_up > hmax] = np.inf
    if thi:
        # strict window: also the last stage must be at least tmin
        if tmin > 0: T[T < tmin] = np.inf
        T[T > thi] = np.inf
    elif tmin > 0:
        T[:, :-1][T[:, :-1] < tmin] = np.inf

    return names, idx, T, dL, lod_idx, detour, dH_up

def partition_dp(times: np.ndarray, t_target: float, n: int, node_pen=None, dL=None, l_target=None, dU=None, u_target=None,
                 w_L=W_L, w_H=W_H, w_J=W_J, gamma=GAMMA):
    """
    Partitions a route into a specified number of stages using dynamic
    programming.
    Args:
        times: Square matrix of estimated transition times in hours.
            Infinite values represent unavailable transitions.
        t_target: Target duration of each stage in hours.
        n: Required number of stages.
    Returns:
        tuple:
            - path: Ordered list of indices defining the selected
                partition boundaries.
            - total_cost: Minimum cumulative partition cost.
    Raises:
        ValueError: If no valid partition exists for the specified number of stages.
    """
    m = times.shape[0]

    def fatigue(k):
        return 1.0 + gamma * (k - 1)
    kbar = float(np.mean([fatigue(k) for k in range(1, n + 1)]))

    extra = np.zeros_like(times, dtype=float)
    if dL is not None and l_target and l_target > 0:
        extra += w_L * (dL / l_target - 1.0) ** 2
    if dU is not None and u_target and u_target > 0:
        u_ref = max(u_target, U_MIN)
        extra += w_H * np.maximum(dU / u_ref - 1.0, 0.0) ** 2
    if node_pen is not None:
        extra += node_pen[None, :]

    best = np.full((n + 1, m), np.inf)
    best[0, 0] = 0.0
    prev = np.full((n + 1, m), -1, dtype=int)
    last_t = np.full((n + 1, m), np.nan)

    cols = np.arange(m)

    with np.errstate(all="ignore"):
        for k in range(1, n + 1):
            kex = fatigue(k)
            Te = times * kex / kbar
            cost = (Te / t_target - 1.0) ** 2 + extra
            if w_J > 0 and k >= 2:
                lt = last_t[k - 1][:, None]
                ok = np.isfinite(lt) & (lt > 0)
                cost = cost + np.where(ok, w_J * np.maximum(Te / lt - 1.0, 0.0) ** 2, 0.0)

            cand = best[k - 1][:, None] + cost
            i = cand.argmin(axis=0)
            v = cand[i, cols]
            best[k] = v
            prev[k] = np.where(np.isfinite(v), i, -1)
            last_t[k] = np.where(np.isfinite(v), Te[i, cols], np.nan)

    if not np.isfinite(best[n, m - 1]):
        raise ValueError(f"Nie znaleziono podziału trasy dla {n}-dniowej podróży.")

    path, j = [m - 1], m - 1
    for k in range(n, 0, -1):
        j = prev[k, j]
        path.append(j)
    return path[::-1], float(best[n, m - 1])

def _hm(h: float) -> str:
    m = int(round(h * 60))
    d, m = divmod(m, 24 * 60)
    hh, mm = divmod(m, 60)
    parts = []
    if d:
        parts.append(f"{d} d")
    if hh:
        parts.append(f"{hh} h")
    if mm or not parts:
        parts.append(f"{mm} min")
    return " ".join(parts)

def lodgings(path: dict[str, Any], db_lodgings: list[dict],
             n: int, tmax: float, beta: float, level: Literal["b", "i", "a"] = "i",
             profile_flag: Literal["w", "n"] | None = "n") -> dict[str, Any]:
    """
    Splits route to days, adjusts accommodation and generates route segments.

    Args:
        path: Path in GeoJSON format with elevation values.
        db_lodgings: List of available lodgings from database.
        n: Number of trip days.
        tmax: Maximal allowed time of one leg of the route in hours.
        beta: Safety margin.
        level: Difficulty: b - beginner, i - intermediate (default), a - advanced.
        profile_flag (literal): "n" - normal routing, "w" - off-trail routing. Defaults to "n".

    Returns:
        dict[str, Any]: Dictionary containing a total cost of the partition,
            target daily time, segments, segment routes and GPX data.

    Raises:
        ValueError: If the number of days is less than one or no valid
            route partition exists for the given parameters.
    """
    if n < 1:
        raise ValueError("Liczba dni musi wynosić co najmniej 1.")

    if profile_flag is None:
        profile_flag = "n"
    if profile_flag not in PROFILES:
        raise ValueError("Nieznany profil. Dozwolone wartości: 'w', 'n'.")
    profile = PROFILES[profile_flag]

    route = np.asarray(path["features"][0]["geometry"]["coordinates"], dtype=float)
    if route.ndim != 2 or len(route) < 2:
        raise ValueError("Trasa jest pusta lub ma mniej niż 2 punkty - wyznacz ją ponownie.")
    lengths, ups, downs, _ = calculate_route_profile(route)
    if lengths[-1] <= 0:
        raise ValueError("Trasa ma zerową długość - nie ma czego dzielić na dni.")

    t_din = float(t_din33466(lengths[-1], ups[-1], downs[-1], level))
    t_target = t_din / n

    if tmax <= MIN_DAY_H:
        raise ValueError(f"Maksymalny czas przejścia etapu musi być większy niż {_hm(MIN_DAY_H)}.")
    elif tmax < MIN_DAY_H + 1:
        raise ValueError(f"Zwiększ maksymalny czas przejścia etapu. Czas {_hm(tmax)} jest zbyt bliski minimum ({_hm(MIN_DAY_H)}).")

    if t_target > MAX_DAY_H:
        min_days = np.ceil(t_din / MAX_DAY_H)
        raise ValueError(
            f"Trasa jest zbyt długa na {n} {'dzień podróży' if n == 1 else 'dniową podróż'}. "
            f"Średni czas przejścia etapów wynosi około {_hm(t_target)} dziennie. "
            f"Zwiększ liczbę dni do co najmniej {min_days}."
        )

    if tmax > 24.0:
        raise ValueError(
            f"Górny limit etapu dziennego (T\u2098\u2090\u2093 = {_hm(tmax)}) nie może przekraczać 24h!"
        )

    # route too hard
    if t_target * (1.0 + beta) > tmax:
        if level == "a":
            hint = "Zwiększ liczbę dni lub zwiększ maksymalny czas etapu."
        else:
            hint = "Zwiększ liczbę dni, zwiększ maksymalny czas etapu lub zmień poziom trudności na wyższy."
        raise ValueError(f"Zbyt wymagająca trasa. Średni czas przejścia etapów przekracza maksymalny czas o około"
                         f" {_hm(t_target * (1.0 + beta) - tmax)}. {hint}")

    # route not hard enough
    if n > 1 and t_target < MIN_DAY_H:
        hint = "Zmniejsz liczbę dni"
        hint += " lub zmień poziom trudności na łatwiejszy." if level != "b" else "."
        raise ValueError(f"Zbyt krótkie etapy. Średni czas przejścia etapów wynosi około {_hm(t_target)}, "
                         f"a minimalny czas przeznaczony na jeden dzień wynosi {_hm(MIN_DAY_H)}. {hint}")

    # not enough lodgings
    if n > 1 and len(db_lodgings) < n - 1:
        raise ValueError(f"Dla podanych parametrów trasy znaleziono o {n - 1 - len(db_lodgings)} noclegów za mało. "
                         f"Zmniejsz liczbę dni lub zwiększ obszar wyszukiwania noclegów.")

    for lo, hi in STAGE_WINDOWS:
        names, idx, T, dL_mat, lod_idx, detour, dU_mat = build_stage_matrix(
            lengths, ups, downs, db_lodgings, tmax, beta, level,
            tmin=lo * t_target, thi=hi * t_target if hi else None)
        node_pen = DETOUR_W * (detour / 1000.0) ** 2
        try:
            bounds, total_cost = partition_dp(T, t_target, n, node_pen, dL=dL_mat, l_target=lengths[-1] / n,
                                              dU=dU_mat, u_target=ups[-1] / n)
            break
        except ValueError:
            continue
    else:
        raise ValueError("Nie znaleziono noclegów dla podanych parametrów trasy. "
                         "Zmień liczbę dni, zwiększ limit czasu etapu "
                         "lub zwiększ obszar wyszukiwania noclegów.")

    stops, chosen_lodgings = [], []
    for b in bounds[1:]:
        li = int(lod_idx[b])
        if li >= 0:
            lod = db_lodgings[li]
            chosen_lodgings.append(lod)
            stops.append((int(idx[b]), [lod["lon"], lod["lat"]]))

    final, splits = build_with_spurs(
        route, lengths, stops,
        lambda a, b: _route_pair(a, b, profile),
        delta_m=1000.0, eps_m=20.0,
    )

    ele = final[:, 2]
    bad = np.isnan(ele)
    if bad.any():
        good = np.flatnonzero(~bad)
        final[:, 2] = 0.0 if good.size == 0 else np.interp(np.arange(len(ele)), good, ele[good])

    full_route = copy.deepcopy(path)
    full_route["features"][0]["geometry"]["coordinates"] = final.tolist()
    gpx = create_gpx(full_route, splits, chosen_lodgings)

    f_lengths, f_ups, f_downs, _ = calculate_route_profile(final)
    dL = float(f_lengths[-1])
    dH_up = float(f_ups[-1])
    dH_down = float(f_downs[-1])
    t_din = float(t_din33466(dL, dH_up, dH_down, level))

    stage_times = [float(T[a, b]) for a, b in zip(bounds[:-1], bounds[1:])]
    stage_lengths = [float(dL_mat[a, b]) for a, b in zip(bounds[:-1], bounds[1:])]

    return {
        "dL": dL,
        "lengths": stage_lengths,
        "times": stage_times,
        "approx_t": t_din,
        "target_time": t_target,
        "total_cost": total_cost,
        "asc": dH_up,
        "desc": dH_down,
        "path": full_route,
        "gpx": gpx,
        "lodgings": chosen_lodgings,
    }