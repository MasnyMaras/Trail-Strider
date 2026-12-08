import unittest

import numpy as np

from app.utils.utils import normalize_route_coordinates


class NormalizeRouteCoordinatesTests(unittest.TestCase):
    def test_interpolates_missing_elevation_from_surrounding_points(self):
        route = normalize_route_coordinates([
            [19.0, 50.0, 100.0],
            [19.001, 50.0],
            [19.002, 50.0, 120.0],
        ])

        np.testing.assert_allclose(route[:, 2], [100.0, 110.0, 120.0])

    def test_fills_missing_route_ends_with_nearest_known_elevation(self):
        route = normalize_route_coordinates([
            [19.0, 50.0],
            [19.001, 50.0, 110.0],
            [19.002, 50.0, 120.0],
            [19.003, 50.0],
        ])

        np.testing.assert_allclose(route[:, 2], [110.0, 110.0, 120.0, 120.0])

    def test_rejects_route_without_enough_elevation_samples(self):
        with self.assertRaisesRegex(ValueError, "insufficient elevation data"):
            normalize_route_coordinates([
                [19.0, 50.0],
                [19.001, 50.0, 110.0],
            ])

    def test_rejects_invalid_horizontal_coordinates(self):
        with self.assertRaisesRegex(ValueError, "longitude or latitude"):
            normalize_route_coordinates([
                [19.0, 50.0, 100.0],
                [float("nan"), 50.0, 110.0],
            ])


if __name__ == "__main__":
    unittest.main()
