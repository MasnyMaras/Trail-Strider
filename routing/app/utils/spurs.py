from concurrent.futures import ThreadPoolExecutor
from typing import Callable

import numpy as np

M_LAT = 110540.0
M_LON = 111320.0

def _to_m(xy: np.ndarray, lat0: float) -> np.ndarray:
    k = np.cos(np.radians(lat0))
    return np.column_stack((xy[:, 0] * M_LON * k, xy[:, 1] * M_LAT))

def nearest_on_polyline(p, track: np.ndarray, lo: int, hi: int) -> tuple[float, int]:
    seg = _to_m(np.asarray(track[lo:hi + 1, :2], float), p[1])
    P = _to_m(np.asarray([p[:2]], float), p[1])[0]
    A, B = seg[:-1], seg[1:]
    AB = B - A
    t = np.clip(((P - A) * AB).sum(1) / np.maximum((AB ** 2).sum(1), 1e-9), 0.0, 1.0)
    d = np.hypot(*(A + t[:, None] * AB - P).T)
    j = int(d.argmin())
    return float(d[j]), lo + j


def find_attach(spur: np.ndarray, track: np.ndarray, lo: int, hi: int,
                eps_m: float, from_end: bool):
    order = range(len(spur) - 1, -1, -1) if from_end else range(len(spur))
    for s in order:
        d, j = nearest_on_polyline(spur[s], track, lo, hi)
        if d <= eps_m:
            return s, j
    return None


def build_with_spurs(track: np.ndarray, lengths: np.ndarray,
                     stops: list[tuple[int, list[float]]],
                     route_fn: Callable[[list[float], list[float]], np.ndarray],
                     delta_m: float = 0.0, eps_m: float = 0.0):
    calls = [(track[i, :2].tolist(), lod) for i, lod in stops]
    with ThreadPoolExecutor(max_workers=8) as ex:
        spurs = list(ex.map(lambda ab: route_fn(*ab), calls))

    parts, splits, cursor, total = [], [], 0, 0
    for (i, _), out in zip(stops, spurs):
        i = max(i, cursor)
        chunk = [track[cursor:i + 1], out[1:]]
        parts += chunk
        total += sum(len(c) for c in chunk)
        splits.append(total - 1)                        # day ends

        back = out[::-1][1:]                            # same line back
        parts.append(back)
        total += len(back)
        cursor = i + 1

    parts.append(track[cursor:])
    return np.vstack(parts), splits