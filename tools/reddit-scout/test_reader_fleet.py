"""Isolated coordination checks: temporary DB only, no browser/scout/customer fixtures."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import reader_fleet as fleet


class Coordination(unittest.TestCase):
    def setUp(self):
        self.directory=tempfile.TemporaryDirectory()
        self.data=patch.object(fleet,'DATA',Path(self.directory.name));self.data.start()
        self.drain=patch.object(fleet,'drain');self.drain.start()
        self.clock=patch('reader_fleet.time.time',return_value=1000);self.now=self.clock.start()
        fleet.handle('elianpc',{'op':'heartbeat','ready':True})
    def tearDown(self):
        self.clock.stop();self.drain.stop();self.data.stop();self.directory.cleanup()
    def claim(self,node): return fleet.handle(node,{'op':'claim','ready':True})
    def test_preferred_and_single_concurrent_lease(self):
        self.assertNotIn('token',self.claim('elian'))
        with ThreadPoolExecutor(max_workers=6) as pool:
            replies=list(pool.map(self.claim,['elianpc']*6))
        tokens=[reply['token'] for reply in replies if 'token' in reply]
        self.assertEqual(len(tokens),1)
        with fleet.connect() as db:
            self.assertNotEqual(db.execute('SELECT token FROM control').fetchone()[0],tokens[0])
    def test_offline_failover_waits_for_lease_and_fences_old_owner(self):
        first=self.claim('elianpc')
        self.now.return_value=1091
        self.assertNotIn('token',self.claim('elian'))
        self.now.return_value=1121
        second=self.claim('elian')
        self.assertIn('token',second)
        with self.assertRaises(ValueError): fleet.handle('elianpc',{'op':'renew','token':first['token']})
        self.assertTrue(fleet.handle('elian',{'op':'renew','token':second['token']})['renewed'])
    def test_access_gate_pauses_both_devices(self):
        first=self.claim('elianpc')
        fleet.handle('elianpc',{'op':'pause','token':first['token'],'reason':'verification required'})
        for node in fleet.NODES:
            self.assertEqual(self.claim(node)['paused'],'verification required')
        fleet.handle('elianpc',{'op':'resume'})
        self.assertIn('token',self.claim('elianpc'))
    def test_invalid_capture_cannot_advance_checkpoint(self):
        first=self.claim('elianpc')
        with self.assertRaises(ValueError):
            fleet.handle('elianpc',{'op':'complete','token':first['token'],'result':{'url':'https://example.com/'}})
        with fleet.connect() as db:
            self.assertEqual(db.execute('SELECT completed FROM jobs WHERE id=0').fetchone()[0],0)
            self.assertEqual(db.execute('SELECT count(*) FROM inbox').fetchone()[0],0)
        self.assertTrue(fleet.handle('elianpc',{'op':'renew','token':first['token']})['renewed'])


if __name__=='__main__': unittest.main()
