// Run inside mc-agent. Uses a fresh /tmp directory, never customer volumes.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
(async () => {
  const scratch = await fs.mkdtemp('/tmp/mc-recreate-check-');
  process.env.VOLUMES_ROOT = scratch;
  const files = require('/app/dist/files');
  const { containerStateStatus } = require('/app/dist/docker');
  try {
    const root = files.serverDataRoot('fixture');
    await fs.mkdir(path.join(root,'world'),{recursive:true});
    await fs.writeFile(path.join(root,'world','sentinel.txt'),'original world');
    await fs.writeFile(path.join(root,'server.properties'),'motd=Original');
    const archivePath = await files.archiveInstallation('fixture','recreate-test');
    assert.equal(await fs.readFile(path.join(root,archivePath,'world','sentinel.txt'),'utf8'),'original world');
    assert.equal(await fs.readFile(path.join(root,archivePath,'server.properties'),'utf8'),'motd=Original');
    assert.deepEqual(await fs.readdir(root),['.previous-installations']);
    console.log('PASS recreation preserves world and settings while clearing the active installation');
    await fs.writeFile(path.join(root,'partial-install.txt'),'new download');
    await files.undoArchive('fixture','recreate-test');
    assert.equal(await fs.readFile(path.join(root,'world','sentinel.txt'),'utf8'),'original world');
    assert.equal(await fs.readFile(path.join(root,'.previous-installations','recreate-test-failed','partial-install.txt'),'utf8'),'new download');
    console.log('PASS rollback restores the old installation and preserves partial replacement files');
    await files.archiveInstallation('fixture','recreate-second');
    assert.equal(await fs.readFile(path.join(root,'.previous-installations','recreate-test-failed','partial-install.txt'),'utf8'),'new download');
    console.log('PASS repeated recreation retains earlier history');
    await assert.rejects(()=>files.archiveInstallation('fixture','../escape'));
    assert.throws(()=>files.serverDataRoot('../escape'));
    console.log('PASS invalid server and archive paths rejected');
    const linkRoot=files.serverDataRoot('link-fixture');
    await fs.mkdir(linkRoot,{recursive:true});
    await fs.symlink(scratch,path.join(linkRoot,'.previous-installations'));
    await assert.rejects(()=>files.archiveInstallation('link-fixture','recreate-test'),/invalid archive directory/);
    console.log('PASS symlink archive directory rejected');
    const realStatfs=fs.statfs;
    fs.statfs=async()=>({bavail:1,bsize:4096,blocks:100});
    await assert.rejects(()=>files.archiveInstallation('fixture','low-disk'),/not enough free disk/);
    fs.statfs=realStatfs;
    console.log('PASS low disk space blocks recreation before moving data');
    assert.equal(containerStateStatus({Running:true,Health:{Status:'starting'}}),'starting');
    assert.equal(containerStateStatus({Running:true,Health:{Status:'unhealthy'}}),'error');
    assert.equal(containerStateStatus({Running:true,Health:{Status:'healthy'}}),'running');
    assert.equal(containerStateStatus({Running:false}),'stopped');
    assert.equal(containerStateStatus({Running:true,Restarting:true}),'starting');
    console.log('PASS health determines readiness rather than container process existence');
  } finally {
    // This deletes only the new scratch directory created above.
    if (!scratch.startsWith('/tmp/mc-recreate-check-')) throw Error('invalid scratch path');
    await fs.rm(scratch,{recursive:true,force:true});
  }
})().catch(()=>{console.error('FAIL isolated recreation checks');process.exitCode=1;});
