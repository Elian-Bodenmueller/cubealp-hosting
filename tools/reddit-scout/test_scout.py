import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import scout


class Boundaries(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old = scout.DATA
        scout.DATA = Path(self.tmp.name)
        self.db = scout.db_open()

    def tearDown(self):
        self.db.close()
        scout.DATA = self.old
        self.tmp.cleanup()

    def post(self, **changes):
        return dict(id='abc1234', subreddit='MinecraftServer', title='Minecraft server hosting help',
                    selftext='We need a paid host for three friends using Fabric.', created_utc=scout.NOW(), **changes)

    def status(self, pid='abc1234'):
        return self.db.execute('SELECT status FROM posts WHERE id=?', (pid,)).fetchone()[0]

    def test_seed_responded(self):
        self.assertEqual(self.status('1xadumn'), 'responded')

    def test_blocked_community(self):
        post = self.post(); post['subreddit'] = 'admincraft'
        scout.ingest(self.db, post)
        self.assertEqual(self.status(), 'excluded')

    def test_stale(self):
        post = self.post(); post['created_utc'] -= 8*86400
        scout.ingest(self.db, post)
        self.assertEqual(self.status(), 'excluded')

    def test_locked(self):
        scout.ingest(self.db, self.post(locked=True))
        self.assertEqual(self.status(), 'excluded')

    def test_free_only(self):
        post = self.post(); post['selftext'] = 'Minecraft free hosting only'
        scout.ingest(self.db, post)
        self.assertEqual(self.status(), 'excluded')

    def test_crosspost(self):
        scout.ingest(self.db, self.post(crosspost_parent='t3_1xadumn'))
        self.assertEqual(self.status(), 'duplicate')

    def test_canonical_host(self):
        post = self.post(url='https://evil.example')
        scout.ingest(self.db, post)
        self.assertTrue(self.db.execute('SELECT url FROM posts WHERE id=?', ('abc1234',)).fetchone()[0].startswith('https://www.reddit.com/'))

    def test_model_invented_evidence_dropped(self):
        post = self.post(); scout.ingest(self.db, post)
        row = self.db.execute('SELECT * FROM posts WHERE id=?', ('abc1234',)).fetchone()
        response = {'message':{'content':json.dumps({'relevant':True,'score':95,'intent':'purchase','evidence':'not in input','reason':'fit'})}}
        with patch.object(scout, 'request_json', return_value=response):
            decision = scout.classify(row)
        self.assertEqual(decision['evidence'], '')
        self.assertFalse(decision['evidence_ok'])

    def test_model_output_tolerant(self):
        text = 'Which host for our Fabric pack?'
        raw = '```json\n{"relevant": "true", "score": "82.0", "category": "Hosting", "evidence": "which host  for our", "reason": "x"}\n```'
        d = scout.parse_model_output(raw, text)
        self.assertEqual((d['relevant'], d['score'], d['intent'], d['evidence_ok']), (True, 82, 'purchase', True))
        with self.assertRaises(ValueError): scout.parse_model_output('no json here', text)

    def test_player_seeking_excluded(self):
        post = self.post(); post['title'] = 'Looking for a minecraft server'; post['selftext'] = 'Modded is fine, I want to make new friends'
        scout.ingest(self.db, post)
        self.assertEqual(self.status(), 'excluded')

    def test_host_brand_community_excluded(self):
        post = self.post(); post['subreddit'] = 'GodlikeHosting'
        scout.ingest(self.db, post)
        self.assertEqual(self.status(), 'excluded')

    def test_stuck_candidate_ranked_by_rules(self):
        scout.ingest(self.db, self.post())
        scout.save(self.db, 'ai_attempts:abc1234', 2)
        scout.triage(self.db)
        row = self.db.execute('SELECT status,intent,score FROM posts WHERE id=?', ('abc1234',)).fetchone()
        self.assertEqual(row['status'], 'needs_rules_check')
        self.assertEqual(row['intent'], 'purchase')
        self.assertGreater(row['score'], 40)

    def test_rules_skip_model_without_intent(self):
        post = self.post(); post['title'] = 'Minecraft server photo of my build'; post['selftext'] = 'Look at this castle on our server'
        scout.ingest(self.db, post)
        with patch.object(scout, 'classify') as model:
            scout.triage(self.db)
        model.assert_not_called()
        self.assertEqual(self.status(), 'excluded')

    def test_owner_decision_not_overwritten(self):
        scout.ingest(self.db, self.post())
        row = self.db.execute('SELECT * FROM posts WHERE id=?', ('abc1234',)).fetchone()
        self.db.execute("UPDATE posts SET status='dismissed' WHERE id='abc1234'")
        scout.finish(self.db, row, scout.assess(self.db, row), None, '')
        self.assertEqual(self.status(), 'dismissed')


    def test_html_escaped(self):
        post = self.post(); post['title'] = '<script>alert(1)</script> Minecraft hosting'
        scout.ingest(self.db, post)
        self.db.execute("UPDATE posts SET status='needs_rules_check' WHERE id='abc1234'")
        scout.render(self.db)
        page = (scout.DATA / 'index.html').read_text()
        self.assertNotIn('<script>', page)
        self.assertIn('&lt;script&gt;', page)

    def test_unknown_rules_no_draft(self):
        scout.ingest(self.db, self.post())
        self.db.execute("UPDATE posts SET status='needs_rules_check' WHERE id='abc1234'")
        scout.render(self.db)
        self.assertIn('No promotional draft', (scout.DATA/'index.html').read_text())


class Learning(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.old = scout.DATA
        scout.DATA = Path(self.tmp.name); self.db = scout.db_open()

    def tearDown(self):
        self.db.close(); scout.DATA = self.old; self.tmp.cleanup()

    def test_owner_decisions_become_examples(self):
        for pid, status, title in [('aaa1111', 'responded', 'Which host for our Fabric pack?'), ('bbb2222', 'dismissed', 'Server photo thread')]:
            self.db.execute("INSERT INTO posts(id,title,body,subreddit,platform,status,discovered) VALUES(?,?,?,?,?,?,?)",
                            (pid, title, 'text', 'MinecraftServer', 'reddit', status, scout.NOW()))
        messages = scout.training_examples(self.db)
        labels = [json.loads(m['content']) for m in messages if m['role'] == 'assistant']
        self.assertTrue(any(l['relevant'] and 'owner answered' in l['reason'] for l in labels))
        self.assertTrue(any(not l['relevant'] and 'owner dismissed' in l['reason'] for l in labels))
        self.assertGreaterEqual(len(labels), len(scout.CONFIG.get('training_examples', [])))


class Opportunity(unittest.TestCase):
    def test_reddit_id_dates(self):
        import opportunity as opp, datetime as dt
        day = lambda ts: dt.datetime.fromtimestamp(ts, dt.timezone.utc).date().isoformat()
        self.assertIn(day(opp.reddit_id_date('1x5e4lw')), ['2026-10-13', '2026-10-14', '2026-10-15'])
        self.assertIn(day(opp.reddit_id_date('1xe62aj')), ['2026-10-23', '2026-10-24', '2026-10-25'])
        self.assertEqual(opp.reddit_id_date('zz'), 0)

    def test_anchor_rejects_crawl_date(self):
        import opportunity as opp
        learned = opp.learn_anchor({}, '1x5e4lw', opp.reddit_id_date('1x5e4lw') + 40 * opp.DAY)
        self.assertEqual(learned, {})

    def test_mirror_urls_canonical(self):
        import opportunity as opp
        for url in ['https://old.reddit.com/r/Minecraft/comments/1xc8pmk/x/', 'https://www.redditmedia.com/r/Minecraft/comments/1xc8pmk/']:
            self.assertEqual(opp.reddit_post(url)[1:], ('1xc8pmk', 'https://www.reddit.com/r/Minecraft/comments/1xc8pmk/'))

    def test_intents(self):
        import opportunity as opp
        cases = {'Completely new to Minecraft hosting, which host should I use?': 'purchase',
                 'Aternos is too laggy for our modpack, alternatives?': 'switching',
                 'How do I set up a modded server for my friends?': 'setup_help',
                 'Help, our server keeps crashing': 'troubleshooting',
                 'Whats the best modpack going around right now': 'pack_choice',
                 'Look at my castle': 'none'}
        for title, intent in cases.items():
            self.assertEqual(opp.detect_intent(title, '')[0], intent, title)

    def test_compatibility(self):
        import opportunity as opp
        self.assertEqual(opp.compatibility('Bedrock server for my kids', '')[0], 'poor')
        self.assertEqual(opp.compatibility('Fabric server for 4 friends in Germany', '')[0], 'good')
        self.assertEqual(opp.compatibility('Server for 40 players in the US', '')[0], 'caution')

    def test_query_choice_prefers_answered_and_cools_down(self):
        import opportunity as opp
        now = 10 * opp.DAY
        stats = {'good q': {'runs': 3, 'responded': 2, 'qualified': 2, 'last_run': now - 3 * opp.DAY},
                 'bad q': {'runs': 3, 'dismissed': 3, 'empty_runs': 2, 'last_run': now - 3 * opp.DAY},
                 'recent q': {'runs': 1, 'responded': 5, 'last_run': now - 3600}}
        self.assertEqual(opp.choose_queries(['bad q', 'good q', 'recent q'], stats, now, 1), ['good q'])

    def test_planner_validation(self):
        import opportunity as opp
        self.assertFalse(opp.planner_query_ok('CubeAlp Minecraft hosting reviews'))
        self.assertTrue(opp.planner_query_ok('which host for cobblemon server friends'))


class NotOurCustomer(unittest.TestCase):
    """Real queue items from 2026-10-29 that scored high but weren't hosting leads."""
    def excluded(self, title, body=''):
        import opportunity as opp
        return bool(opp.not_our_customer(title, body) or opp.player_seeking(title, body))

    def test_recruiting_reviews_and_consoles_are_out(self):
        self.assertTrue(self.excluded('Looking for people to host a smp server with!! <3', 'doing it alone feels overwhelming'))
        self.assertTrue(self.excluded('REVIVING OG FACTIONS | Looking for the Right People!'))
        self.assertTrue(self.excluded('Looking for an Investor/Business Partner for a Minecraft Server Network'))
        self.assertTrue(self.excluded('Extremely Disappointing Experience with Redstone Servers - Think Twice Before Buying!'))
        self.assertTrue(self.excluded('cannot play with my family', 'all my family has a switch'))
        self.assertTrue(self.excluded('Better alternative to Wisehosting?', 'running Geyser because we have a Bedrock player'))
        self.assertTrue(self.excluded('Looking for small cobblemon modpack servers'))

    def test_real_hosting_requests_stay(self):
        self.assertFalse(self.excluded('Which host should I use for a modded server with friends?'))
        self.assertFalse(self.excluded('Switching from Apex Hosting - which host is better?', 'want to move to another host'))
        self.assertFalse(self.excluded('Bad experience with Aternos, which host do you recommend?'))
        self.assertFalse(self.excluded('Looking for a server host for my modpack', 'need something cheap for 4 players'))


if __name__ == '__main__': unittest.main()
