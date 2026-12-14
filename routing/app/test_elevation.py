"""Unit tests for ``normalize_route_coordinates`` (elevation gaps in BRouter output).

Run from ``routing/``: ``python -m unittest app.test_elevation``.
"""

import unittest

import numpy as np

from app.utils.utils import normalize_route_coordinates


class NormalizeRouteCoordinatesTests(unittest.TestCase):
    """Elevation interpolation and input validation of route coordinates."""

    def test_interpolates_missing_elevation_from_surrounding_points(self):
        """A gap between two known points gets the distance-weighted value."""
        route = normalize_route_coordinates([
            [19.0, 50.0, 100.0],
            [19.001, 50.0],
            [19.002, 50.0, 120.0],
        ])

        np.testing.assert_allclose(route[:, 2], [100.0, 110.0, 120.0])

    def test_fills_missing_route_ends_with_nearest_known_elevation(self):
        """Missing values at the start/end copy the nearest known elevation."""
        route = normalize_route_coordinates([
            [19.0, 50.0],
            [19.001, 50.0, 110.0],
            [19.002, 50.0, 120.0],
            [19.003, 50.0],
        ])

        np.testing.assert_allclose(route[:, 2], [110.0, 110.0, 120.0, 120.0])

    def test_rejects_route_without_enough_elevation_samples(self):
        """Fewer than 2 known elevations cannot be interpolated and raise."""
        with self.assertRaisesRegex(ValueError, "insufficient elevation data"):
            normalize_route_coordinates([
                [19.0, 50.0],
                [19.001, 50.0, 110.0],
            ])

    def test_rejects_invalid_horizontal_coordinates(self):
        """A NaN longitude or latitude is rejected instead of being passed on."""
        with self.assertRaisesRegex(ValueError, "longitude or latitude"):
            normalize_route_coordinates([
                [19.0, 50.0, 100.0],
                [float("nan"), 50.0, 110.0],
            ])


if __name__ == "__main__":
    unittest.main()
