"""Pillow upgrade compatibility: generated images and fake account storage only."""
import base64
from copy import deepcopy
from io import BytesIO
import unittest
from PIL import Image
from backend.dashboard_profile import process_avatar
import test_security as fixture


def image_bytes(fmt, size=(400, 200), **options):
    output = BytesIO()
    Image.new('RGB', size, 'navy').save(output, format=fmt, **options)
    return output.getvalue()


class PillowCompatibilityTests(unittest.TestCase):
    def test_all_accepted_formats_reencode_to_bounded_jpeg(self):
        for fmt in ['JPEG', 'PNG', 'WEBP']:
            with self.subTest(format=fmt):
                uri = process_avatar(BytesIO(image_bytes(fmt)))
                with Image.open(BytesIO(base64.b64decode(uri.split(',')[1]))) as result:
                    self.assertEqual(result.format, 'JPEG')
                    self.assertEqual(result.size, (256, 128))
                    self.assertEqual(result.mode, 'RGB')
                    self.assertFalse(result.getexif())

    def test_exif_orientation_applied_and_metadata_removed(self):
        exif = Image.Exif()
        exif[274] = 6
        exif[270] = 'private test metadata'
        uri = process_avatar(BytesIO(image_bytes('JPEG', size=(40, 20), exif=exif)))
        with Image.open(BytesIO(base64.b64decode(uri.split(',')[1]))) as result:
            self.assertEqual(result.size, (20, 40))
            self.assertFalse(result.getexif())
            self.assertNotIn(b'private test metadata', base64.b64decode(uri.split(',')[1]))

    def test_invalid_oversize_unexpected_and_pixel_limit_rejected(self):
        cases = [b'', b'not an image', b'<svg onload="bad()"/>', b'x' * (1024*1024+1),
                 image_bytes('GIF'), image_bytes('TIFF'), image_bytes('PNG', size=(3001,3000))]
        for raw in cases:
            with self.subTest(size=len(raw)):
                with self.assertRaises(ValueError):
                    process_avatar(BytesIO(raw))


class AvatarProfilePersistenceTests(unittest.TestCase):
    setUpClass = classmethod(fixture.SecurityRouteTests.setUpClass.__func__)
    setUp = fixture.SecurityRouteTests.setUp
    post = fixture.SecurityRouteTests.post

    def test_upload_persists_after_reload_and_invalid_input_keeps_saved_avatar(self):
        other = deepcopy(self.db.records['users'][1])
        for fmt in ['JPEG','PNG','WEBP']:
            response = self.post('/dashboard/profile', {'action':'avatar','avatar_action':'upload',
                'avatar_image':(BytesIO(image_bytes(fmt)), 'photo.'+fmt.lower())})
            self.assertEqual(response.status_code,302)
            saved = self.db.records['users'][0]['avatar_image']
            self.assertTrue(saved.startswith('data:image/jpeg;base64,'))
            self.assertIn(saved.encode(), self.client.get('/dashboard?tab=profile').data)
            self.assertEqual(self.db.records['users'][1],other)
        response = self.post('/dashboard/profile', {'action':'avatar','avatar_action':'upload',
            'avatar_image':(BytesIO(b'bad image'), 'photo.png')})
        self.assertEqual(response.status_code,302)
        self.assertEqual(self.db.records['users'][0]['avatar_image'],saved)
        self.assertIn(saved.encode(),self.client.get('/dashboard?tab=profile').data)
        # Existing preferences and preset remain intact across the upgrade path.
        self.assertEqual(self.db.records['users'][1],other)
