import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Layout from "../components/Layout";
import { api, type ScoutLearning, type ScoutOverview, type ScoutPost } from "../api";
import "./scout.css";

const views = [["queue","Review queue"],["new","Awaiting AI"],["responded","Answered"],["dismissed","Dismissed"],["all","All records"]];
// Explicit buying intent is kept visibly apart from inferred/speculative channels.
const intents: Record<string,[string,string]> = {
  purchase:["Wants a host","explicit"], switching:["Switching host","explicit"], setup_help:["Setup help","support"],
  troubleshooting:["Troubleshooting","support"], pack_choice:["Choosing a pack","support"],
  partnership:["Partnership · speculative","speculative"], editorial:["Editorial channel","speculative"],
  listing:["Directory listing","speculative"], none:["No clear intent","support"] };
const dateSources: Record<string,string> = { reddit_id_estimate:"date from Reddit post ID (±1 day)",
  search_date_matches_id:"date confirmed by search index and post ID", search_index_date:"date from search index",
  modrinth_updated:"last pack update (Modrinth API)", reddit_thread_html:"publication time from live Reddit thread" };
function parseCompat(raw?: string): { level: string; notes: string[] } | null {
  if (!raw) return null;
  try { const c = JSON.parse(raw); return typeof c?.level === "string" ? { level: c.level, notes: Array.isArray(c.notes) ? c.notes : [] } : null; }
  catch { return null; }
}

function Learning({ learning, research }: { learning: ScoutLearning; research: ScoutOverview["researchStatus"] }) {
  const lanes = Object.entries(learning.lanes);
  return <details className="card"><summary>What the research is learning</summary>
    {research?.engines && <p className="small">Search engines: {Object.entries(research.engines).map(([e,s])=>`${e} ${s}`).join(" · ")}. Last run: {research.searches??0} searches, {research.fresh??0} fresh results, {research.stale??0} old threads skipped, {research.added??0} new{research.sponsored?`, ${research.sponsored} modpacks skipped because they already have a hosting partner`:""}.</p>}
    {lanes.length>0 && <div className="table-wrap"><table className="table"><thead><tr><th>Lane</th><th>Found</th><th>Open</th><th>Answered</th><th>Dismissed</th><th>Filtered</th></tr></thead>
      <tbody>{lanes.map(([lane,s])=><tr key={lane}><td>{lane}</td><td>{s.found}</td><td>{s.open}</td><td>{s.answered}</td><td>{s.dismissed}</td><td>{s.excluded}</td></tr>)}</tbody></table></div>}
    {learning.queries.length>0 && <><p className="small"><strong>Queries by result</strong> (answered and open finds count up, dismissals count down):</p>
      <ul className="scout-queries">{learning.queries.map(q=><li key={q.query}><code>{q.query}</code> <span className="muted small">{q.engine} · {q.runs} runs · {q.fresh} fresh · {q.useful} useful{q.dismissed?` · ${q.dismissed} dismissed`:""}</span></li>)}</ul></>}
    {learning.followups.length>0 && <p className="small">Next follow-up searches: {learning.followups.join(" · ")}</p>}
    <p className="muted small">{learning.learnedDateAnchors} learned date anchors for Reddit post IDs.{learning.plannerNote?` AI query planner: ${learning.plannerNote}.`:""}</p>
  </details>;
}

const labels: Record<string,string> = { review:"Draft ready for review", needs_source_check:"Verify live source and date", needs_rules_check:"Check community rules", new:"Awaiting screening", responded:"Answered", dismissed:"Dismissed", excluded:"Excluded", duplicate:"Duplicate", expired:"Expired" };

function Post({ post, reload }: { post: ScoutPost; reload: () => void }) {
  const [draft,setDraft] = useState(post.draft || "");
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const safeUrl = post.url && /^https:\/\/[a-zA-Z0-9.-]+(?:\/|$)/.test(post.url) ? post.url : null;
  async function mark(status: "responded" | "dismissed") {
    setBusy(true); setMessage("");
    try { await api.scoutSetStatus(post.id,status); reload(); }
    catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(draft); setMessage("Copied. Review the live thread before posting."); }
    catch { setMessage("Copy unavailable. Select the reply text and copy manually."); }
  }
  return <article id={`scout-post-${post.id}`} className="card scout-post">
    <div className="scout-meta"><span className="chip">{labels[post.status] || post.status}</span>{post.subreddit && <span>{post.platform && post.platform!=="reddit"?post.platform:`r/${post.subreddit}`}</span>}{post.opportunity_type && <span className="chip">{post.opportunity_type.replace(/_/g," ")}</span>}{post.created ? <span>{new Date(post.created*1000).toLocaleDateString()}</span> : <span>Publication date unverified</span>}{post.score>0 && <span>Fit {post.score}/100</span>}</div>
    <h2>{safeUrl ? <a href={safeUrl} target="_blank" rel="noopener noreferrer">{post.title || `Previously answered · ${post.id}`}</a> : post.title || `Previously answered · ${post.id}`}</h2>
    {post.intent && intents[post.intent] && <div className="scout-meta"><span className={`chip scout-intent ${intents[post.intent][1]}`}>{intents[post.intent][0]}</span>{post.date_source && <span>{dateSources[post.date_source] || post.date_source.replace(/_/g," ")}</span>}{post.query && <span title="Search that found it">via “{post.query}”</span>}</div>}
    {post.evidence_quote && <blockquote className="scout-quote">“{post.evidence_quote}”</blockquote>}
    {post.reason && <p>{post.reason}</p>}
    {(()=>{const c=parseCompat(post.compat);return c && <p className={`small scout-fit ${c.level}`}><strong>CubeAlp fit: {c.level==="good"?"good":c.level==="caution"?"check first":"poor"}</strong>{c.notes.length?` · ${c.notes.join(" · ")}`:""}</p>;})()}
    {post.uncertainty && <p className="muted small"><strong>Uncertain:</strong> {post.uncertainty}</p>}
    {post.model_note && <p className="muted small"><strong>AI note:</strong> {post.model_note}</p>}
    {post.thread_check && <div className="scout-notice"><strong>Thread assessment: {post.thread_check.assessment.replace(/_/g," ")}</strong><p>{post.thread_check.reason}</p><p className="small">Read {post.thread_check.comments_seen} of {post.thread_check.comment_count} reported comments · {new Date(post.thread_check.checked_at*1000).toLocaleString()}{!post.thread_check.comments_complete?" · some comments may be unloaded":""}. Community rules still need review.</p>{post.thread_check.comments.length>0 && <details><summary>Visible conversation</summary>{post.thread_check.comments.map((c,i)=><p key={i} className="scout-excerpt"><strong>{c.op?"Post author":c.bot?"Moderator bot":"Reply"}: </strong>{c.text}</p>)}</details>}</div>}
    {post.next_action && <p className="muted small"><strong>Next step:</strong> {post.next_action}</p>}
    {post.source_kind && <p className="muted small">Evidence: {post.source_kind.replace(/_/g," ")}{post.verified_at?` · checked ${new Date(post.verified_at*1000).toLocaleString()}`:""}. This is evidence provenance, not approval to advertise.</p>}
    {post.body && <details><summary>Read post excerpt</summary><p className="scout-excerpt">{post.body}</p></details>}
    {post.status==="needs_rules_check" && <p className="scout-notice">Review this community’s current rules and the live conversation. Promotional drafting is held until its rules are approved.</p>}
    {post.status==="needs_source_check" && <p className="scout-notice">The live source needs verification. This may be old or resolved; open the thread first. Promotional drafting is held.</p>}
    {post.draft && post.status==="review" && <label>Reply to review<textarea rows={7} value={draft} onChange={e=>setDraft(e.target.value)} /><span className="muted small">Edits stay in this browser until you copy them. Posting is always manual.</span></label>}
    <div className="row-actions">
      {post.draft && post.status==="review" && <button onClick={copy}>Copy reply</button>}
      {safeUrl && <a className="button secondary" href={safeUrl} target="_blank" rel="noopener noreferrer">Open thread</a>}
      {post.status!=="responded" && <button className="secondary" disabled={busy} onClick={()=>mark("responded")}>Mark answered</button>}
      {post.status!=="dismissed" && post.status!=="responded" && <button className="ghost" disabled={busy} onClick={()=>mark("dismissed")}>Dismiss</button>}
    </div>
    {message && <p role="status" className="small">{message}</p>}
  </article>;
}

export default function AdminReddit() {
  const [overview,setOverview] = useState<ScoutOverview|null>(null);
  const [posts,setPosts] = useState<ScoutPost[]>([]);
  const [view,setView] = useState(()=>{const value=new URLSearchParams(window.location.search).get("view");return views.some(([id])=>id===value)?value!:"queue";});
  const [q,setQ] = useState(()=>new URLSearchParams(window.location.search).get("q") || "");
  const [search,setSearch] = useState(q);
  const [offset,setOffset] = useState(0);
  const [total,setTotal] = useState(0);
  const [version,setVersion] = useState(0);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);
  useEffect(()=>{const timer=setTimeout(()=>{setSearch(q);setOffset(0);},350);return()=>clearTimeout(timer);},[q]);
  useEffect(()=>{
    let active=true;
    setLoading(true);
    Promise.all([api.scoutOverview(),api.scoutPosts({view,q:search,offset:String(offset)})]).then(([o,p])=>{
      if(active){setOverview(o);setPosts(p.posts);setTotal(p.total);setError("");}
    }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[view,search,offset,version]);
  useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden)setVersion(v=>v+1);},60000);return()=>clearInterval(timer);},[]);
  const counts=overview?.counts || {};
  return <Layout>
    <div className="page-head"><div><p className="muted small"><Link to="/admin">Admin</Link> / Opportunity scout</p><h1>Find the right place for CubeAlp.</h1><p className="muted">Hosting requests, modpack partnerships, editorial opportunities and listings. Evidence first; outreach stays in your hands.</p></div><button className="secondary" disabled={loading} onClick={()=>setVersion(v=>v+1)}>{loading?"Refreshing…":"Refresh"}</button></div>
    {error && <div className="card error" role="alert">{error}</div>}
    <div className="scout-banner"><strong>Human review required</strong><span>No automatic comments, messages or votes. Your existing CubeAlp admin login protects this workspace.</span></div>
    {overview && <>
      <div className="stat-grid">
        {[["Candidates to review",(counts.review||0)+(counts.needs_rules_check||0)+(counts.source_checks||0)],["Drafts ready",counts.review||0],["Answered",counts.responded||0],["Awaiting AI",counts.awaiting_screening??counts.new??0]].map(([label,value])=><div className="card stat" key={label}><div className="muted small">{label}</div><div className="stat-value">{value}</div></div>)}
      </div>
      {overview.readerFleet && <section className="card"><h2>Browser readers</h2><p>{overview.readerFleet.paused?`Collection paused: ${overview.readerFleet.paused}`:overview.readerFleet.active?`Reading on ${overview.readerFleet.active==="elianpc"?"ElianPC":"laptop Elian"}`:"Waiting for the next search or an available reader"}</p><ul>{overview.readerFleet.nodes.map(node=><li key={node.id}><strong>{node.id==="elianpc"?"ElianPC (preferred)":"Laptop Elian (fallback)"}</strong> · {!node.online?"Offline":!node.ready?"Setup or recovery needed":overview.readerFleet?.active===node.id?"Reading":"Standby"} · {node.status}</li>)}</ul>{overview.readerFleet.paused && <p className="muted small">Use “Verify Reddit” in the CubeAlpReader folder on the affected machine. Complete any verification yourself, close that dedicated Edge window, then use “Resume reader”.</p>}{overview.readerFleet.pendingImports>0 && <p className="muted small">{overview.readerFleet.pendingImports} capture batches waiting for server import.</p>}</section>}
      <details className="card"><summary>Discovery status and search coverage</summary>
      <section className="card scout-connection"><div><h2>{overview.sourceConfigured?"Discovery configured":"Connect discovery"}</h2><p>{overview.status}</p>{!overview.sourceConfigured && <p className="muted">The worker is installed on your home server. Approved read-only Reddit API access is needed before it can find new posts. Credentials stay on the server.</p>}</div><div className="scout-meta"><span>{overview.worker}</span><span>{overview.model}</span><span>{overview.updatedUtc?`Last run: ${new Date(overview.updatedUtc).toLocaleString()}`:"Waiting for first run"}</span></div></section>
      {overview.learning && <Learning learning={overview.learning} research={overview.researchStatus} />}
      {overview.redditHtml?.pages?.some(p=>p.scrolls!==undefined) && <p className="muted small">Scroll coverage: {overview.redditHtml.pages.filter(p=>p.scrolls!==undefined).map(p=>`${p.url?new URL(p.url).pathname:"Page"}: ${p.scrolls} scrolls, ${p.coverage_complete?"boundary reached":p.coverage_reason || "incomplete"}`).join(" · ")}</p>}
      {overview.redditHtml && <details className="card" open><summary>Direct Reddit searches and thread checks</summary><p>{overview.redditHtml.status || "Waiting for the first browser collection"}</p>{overview.redditHtml.checked_at && <p className="muted small">Last attempt: {new Date(overview.redditHtml.checked_at*1000).toLocaleString()}</p>}<ul>{overview.redditHtml.search_urls.map(url=>{const page=overview.redditHtml?.pages?.find(p=>p.url===url);return <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{new URL(url).pathname}{new URL(url).search}</a> <span className="small">{page?`${page.state}${page.results!==undefined?` · ${page.results} results`:""}${page.error?` · ${page.error}`:""}`:"Not visited in this attempt"}</span></li>;})}</ul>{overview.redditHtml.pages?.filter(p=>!p.url).map((p,i)=><p key={i} className="small">{p.error || p.state}</p>)}<p className="muted small">Your browser may show results that Reddit does not serve to the home server. Access challenges pause collection; they do not count as empty searches. Replies remain manual.</p></details>}
      <details className="card"><summary>Search coverage and boundaries</summary><p>{overview.queries.length} query templates plus local AI follow-ups. {overview.discoveryMode==="server_web"?`Research runs every 15 minutes with an adaptive search budget and direct Reddit browser checks when available; local screening uses at most ${overview.limits.modelCalls} model calls per hour.`:`Up to ${overview.limits.searches} searches and ${overview.limits.feeds} feeds per cycle.`} Verified time-sensitive requests use a {overview.limits.maxAgeDays}-day window. Unknown dates and evergreen channel policies are labelled separately.</p><p className="muted">Approved communities: {overview.approvedCommunities.length?overview.approvedCommunities.join(", "):"None yet — promotional drafts remain held."}</p><p>Communities watched alongside broader web research: {overview.subreddits.map(s=>`r/${s}`).join(" · ")}</p><ul>{overview.queries.map(query=><li key={query}>{query}</li>)}</ul></details>
      </details>
    </>}
    <div className="tabs">{views.map(([id,label])=><button key={id} className={`tab ${view===id?"active":""}`} onClick={()=>{setView(id);setOffset(0);}}>{label}</button>)}</div>
    <div className="scout-search"><input aria-label="Search opportunities" placeholder="Search post ID, title or text…" value={q} onChange={e=>setQ(e.target.value)} /><span className="muted small">{total} records</span>{q && <button className="secondary" onClick={()=>setQ("")}>Clear search</button>}</div>
    {loading && !overview?<p className="muted">Connecting to your home server…</p>:posts.length?posts.map(p=><Post key={`${p.id}:${p.status}`} post={p} reload={()=>setVersion(v=>v+1)} />):<div className="card empty"><h2>{view==="queue"?"Your review queue is clear":"No matching records"}</h2><p className="muted">{overview?.sourceConfigured?"New matches will appear after the next discovery and screening run.":"Once discovery is connected, suitable questions will appear here. Previously answered posts are already tracked."}</p></div>}
    {total>30 && <div className="row-actions"><button disabled={offset===0||loading} onClick={()=>setOffset(n=>Math.max(0,n-30))}>Previous</button><span>{offset+1}–{Math.min(offset+30,total)} of {total}</span><button disabled={offset+30>=total||loading} onClick={()=>setOffset(n=>n+30)}>Next</button></div>}
  </Layout>;
}
