import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { openSwarmStore } from '@simpleswarm/swarm';
import { parseDollars, parseModel, parsePrompt } from '../apps/shared/prompt.ts';

const roots: string[]=[];
const prompt = '# Pelican mission\n\nFinal output: pelican.svg\n\nDraw a pelican.\n\n## Definition of Done\n\nA valid self-contained SVG depicts a pelican riding a bicycle.';
async function fixture() { const path=await mkdtemp(join(tmpdir(),'swarm-cli-'));roots.push(path);await writeFile(join(path,'prompt.md'),prompt);return path; }
async function cli(root: string,...args:string[]) {
  const child=Bun.spawn([process.execPath,'run',join(import.meta.dir,'../apps/cli/main.ts'),...args],{env:{...process.env,SWARM_DATA_DIR:join(root,'data')},stdout:'pipe',stderr:'pipe'});
  const [stdout,stderr,code]=await Promise.all([new Response(child.stdout).text(),new Response(child.stderr).text(),child.exited]);return {stdout,stderr,code};
}
afterEach(async()=>{for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});});

describe('operator launch contract',()=>{
  test('requires an explicit done section and safe exact settings',()=>{
    expect(parsePrompt(prompt)).toEqual({task:prompt.split('## Definition')[0]!.trim(),definitionOfDone:'A valid self-contained SVG depicts a pelican riding a bicycle.',finalOutput:'pelican.svg'});
    expect(()=>parsePrompt('Draw something')).toThrow('Definition of Done');
    expect(parseDollars('50')).toBe(50_000_000);expect(parseDollars('0.01')).toBe(10_000);
    for(const value of ['0','-1','1e2','NaN','0.001'])expect(()=>parseDollars(value)).toThrow();
    expect(parseModel('opus48').id).toBe('claude-opus-4-8');expect(()=>parseModel('latest')).toThrow('No model substitution');
    // Source: Pi upgrade plan. OpenAI retired gpt-5.5 from Codex; gpt-6.1-sol replaces it and old aliases are never substituted.
    for(const alias of ['gpt61','gpt-6.1-sol','openai-codex/gpt-6.1-sol'])expect(parseModel(alias)).toEqual({provider:'openai-codex',id:'gpt-6.1-sol',thinking:'high'});
    for(const alias of ['gpt55','gpt-5.5','openai-codex/gpt-5.5'])expect(()=>parseModel(alias)).toThrow('No model substitution');
  });
  test('queues exact thirty-agent settings and persists status without model work',async()=>{
    const root=await fixture();const launch=await cli(root,'30','opus48','50',join(root,'prompt.md'));expect(launch.code).toBe(0);
    const receipt=JSON.parse(launch.stdout);expect(receipt.agents).toBe(30);expect(receipt.capUsdEquivalent).toBe(50);expect(receipt.model).toEqual({provider:'anthropic',id:'claude-opus-4-8',thinking:'high'});
    expect(receipt.workingTargetUsdEquivalent).toBeNull();
    const status=await cli(root,'status',receipt.id);expect(status.code).toBe(0);const run=JSON.parse(status.stdout);expect(run.status).toBe('queued');expect(run.agents).toHaveLength(30);expect(run.agents.every((agent:{sessionId:null})=>agent.sessionId===null)).toBe(true);expect(run.spec.finalOutput).toBe('pelican.svg');
    expect(Object.hasOwn(run.spec,'workingTargetMicros')).toBe(false);
    const stop=await cli(root,'stop',receipt.id);expect(stop.code).toBe(0);expect(JSON.parse(stop.stdout).status).toBe('cancelled');
  });
  test('invalid launches do not create a swarm',async()=>{
    const root=await fixture();for(const args of [['0','opus48','50'],['30','latest','50'],['30','gpt55','50'],['30','gpt61','-1']])expect((await cli(root,...args,join(root,'prompt.md'))).code).toBe(1);
    expect(JSON.parse((await cli(root,'status')).stdout).swarms).toEqual([]);
  });
  test('persists positive working targets up to the separate hard ceiling without starting agents',async()=>{
    const root=await fixture();
    for(const target of ['0.25','6']) {
      const launch=await cli(root,'launch','2','opus48','6',join(root,'prompt.md'),'--working-target',target);
      expect(launch.code).toBe(0);
      const receipt=JSON.parse(launch.stdout);
      expect(receipt).toMatchObject({status:'queued',agents:2,capUsdEquivalent:6,workingTargetUsdEquivalent:Number(target)});
      const status=await cli(root,'status',receipt.id);expect(status.code).toBe(0);
      const run=JSON.parse(status.stdout);
      expect(run.spec).toMatchObject({budgetMicros:6_000_000,workingTargetMicros:parseDollars(target)});
      expect(run.agents.every((agent:{sessionId:null})=>agent.sessionId===null)).toBe(true);
    }
  });
  test('rejects invalid, missing, duplicated and unknown target flags without queuing any run',async()=>{
    const root=await fixture();
    const cases=[
      ...['0','-1','6.01','NaN','1e0','0.001',''].map(value=>['--working-target',value]),
      ['--working-target'],
      ['--working-target','0.25','--working-target','0.50'],
      ['--seed-dir',root,'--seed-dir',root,'--working-target','0.25'],
      ['--unknown-target','0.25'],
    ];
    for(const flags of cases) {
      const launch=await cli(root,'2','opus48','6',join(root,'prompt.md'),...flags);
      expect(launch.code).toBe(1);expect(launch.stderr.trim().length).toBeGreaterThan(0);
      const status=await cli(root,'status');expect(status.code).toBe(0);
      expect(JSON.parse(status.stdout).swarms).toEqual([]);
    }
  // 22 CLI processes run one after another; bun's 5 s default fails on a busy machine. 30 s matches scripts/ci-local.sh.
  },30_000);
  test('accepts seed directory and working target flags in either order with byte-exact seeds',async()=>{
    const root=await fixture();const seeds=join(root,'seed directory');await mkdir(seeds);
    const bytes=Buffer.from([0,255,1,42,128]);await writeFile(join(seeds,'reference.bin'),bytes);
    for(const flags of [
      ['--seed-dir',seeds,'--working-target','0.25'],
      ['--working-target','0.25','--seed-dir',seeds],
    ]) {
      const launch=await cli(root,'2','opus48','6',join(root,'prompt.md'),...flags);expect(launch.code).toBe(0);
      const receipt=JSON.parse(launch.stdout);
      const store=openSwarmStore(join(root,'data/swarm.sqlite'));
      try {
        expect(store.getSwarm(receipt.id)).toMatchObject({status:'queued',spec:{budgetMicros:6_000_000,workingTargetMicros:250_000}});
        expect(Buffer.from(store.readFile(receipt.id,'reference.bin').contentBase64,'base64')).toEqual(bytes);
        expect(store.reservations(receipt.id)).toEqual([]);
      } finally {store.close();}
    }
  });
  test('uses a fallback title when a valid prompt begins with an empty heading',async()=>{
    const root=await fixture();await writeFile(join(root,'prompt.md'),prompt.replace('# Pelican mission','#'));
    const launch=await cli(root,'1','opus48','50',join(root,'prompt.md'));expect(launch.code).toBe(0);
    const run=JSON.parse((await cli(root,'status',JSON.parse(launch.stdout).id)).stdout);
    expect(run.spec.title).toBe('New swarm');expect(run.spec.task).toContain('Draw a pelican.');expect(run.status).toBe('queued');
  });
  test('exports byte-exact files and evidence into a new directory, never overwrites',async()=>{
    const root=await fixture();const launch=JSON.parse((await cli(root,'1','opus48','50',join(root,'prompt.md'))).stdout);
    const store=openSwarmStore(join(root,'data/swarm.sqlite'));
    const bytes=Buffer.from([0,1,255,4]);store.seedFiles(launch.id,[{path:'reference/sample.bin',baseRevision:0,contentBase64:bytes.toString('base64')}]);store.stopSwarm(launch.id,'Export fixture');store.close();
    const destination=join(root,'result');expect((await cli(root,'export',launch.id,destination)).code).toBe(0);expect(await readFile(join(destination,'workspace/reference/sample.bin'))).toEqual(bytes);
    expect(JSON.parse(await readFile(join(destination,'receipt.json'),'utf8')).run.id).toBe(launch.id);expect((await readFile(join(destination,'trace.jsonl'),'utf8')).length).toBeGreaterThan(0);
    await writeFile(join(destination,'sentinel'),'preserve');expect((await cli(root,'export',launch.id,destination)).code).toBe(1);expect(await readFile(join(destination,'sentinel'),'utf8')).toBe('preserve');
  });
});

// Plan SWAR-6 piece 3: a review command that fingerprints the final output and the definition of done itself.
describe('operator review command',()=>{
  const sha256=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
  const svg='<svg xmlns="http://www.w3.org/2000/svg"><title>Pelican on a bicycle</title><circle cx="40" cy="80" r="12"/></svg>';
  async function finishedRun(root:string,output:string|null){
    const launch=JSON.parse((await cli(root,'1','opus48','50',join(root,'prompt.md'))).stdout);
    const store=openSwarmStore(join(root,'data/swarm.sqlite'));
    try {
      if(output!==null)store.seedFiles(launch.id,[{path:'pelican.svg',baseRevision:0,contentBase64:Buffer.from(output).toString('base64')}]);
      store.stopSwarm(launch.id,'Review fixture: cancelled before any model work');
    } finally {store.close();}
    return launch.id as string;
  }
  const storedReviews=(root:string)=>{const database=new Database(join(root,'data/swarm.sqlite'));try{return database.query('SELECT * FROM artifact_assessments').all();}finally{database.close();}};

  test('records a passing review whose hashes come from the stored output bytes and shows it in status',async()=>{
    const root=await fixture();const id=await finishedRun(root,svg);
    const review=await cli(root,'review',id,'--pass','Valid SVG','Parsed and rendered the exact bytes.','--pass','Depicts a pelican riding a bicycle','Rendered at 400px; rider and wheels are visible.');
    expect(review.stderr).toBe('');expect(review.code).toBe(0);
    expect(JSON.parse(review.stdout)).toMatchObject({verdict:'passed',path:'pelican.svg',revision:1,sha256:sha256(svg),definitionOfDoneSha256:sha256('A valid self-contained SVG depicts a pelican riding a bicycle.')});
    const run=JSON.parse((await cli(root,'status',id)).stdout);
    expect(run.status).toBe('cancelled');
    expect(run.artifactAssessment).toMatchObject({verdict:'passed',revision:1,sha256:sha256(svg),checks:[
      {name:'Valid SVG',passed:true,evidence:'Parsed and rendered the exact bytes.'},
      {name:'Depicts a pelican riding a bicycle',passed:true,evidence:'Rendered at 400px; rider and wheels are visible.'},
    ]});
  });

  test('any failed check makes the review fail',async()=>{
    const root=await fixture();const id=await finishedRun(root,svg);
    const review=await cli(root,'review',id,'--pass','Valid SVG','Parsed the bytes.','--fail','Depicts a pelican riding a bicycle','No bicycle is drawn.');
    expect(review.code).toBe(0);expect(JSON.parse(review.stdout).verdict).toBe('failed');
    expect(JSON.parse((await cli(root,'status',id)).stdout).artifactAssessment.verdict).toBe('failed');
  });

  test('refuses an unfinished run and stores nothing',async()=>{
    const root=await fixture();const launch=JSON.parse((await cli(root,'1','opus48','50',join(root,'prompt.md'))).stdout);
    const review=await cli(root,'review',launch.id,'--pass','Valid SVG','Looked fine.');
    expect(review.code).toBe(1);expect(review.stderr).toContain('Finish the run');
    expect(storedReviews(root)).toEqual([]);
  });

  test('refuses a pass when the expected output is missing, but records a failed review of the missing file',async()=>{
    const root=await fixture();const id=await finishedRun(root,null);
    const pass=await cli(root,'review',id,'--pass','Valid SVG','Claimed to exist.');
    expect(pass.code).toBe(1);expect(pass.stderr).toContain('missing expected output');
    expect(storedReviews(root)).toEqual([]);
    const fail=await cli(root,'review',id,'--fail','Output exists','pelican.svg was never published.');
    expect(fail.code).toBe(0);expect(JSON.parse(fail.stdout)).toMatchObject({verdict:'failed',revision:0,sha256:null});
  });

  test('refuses malformed check arguments and stores nothing',async()=>{
    const root=await fixture();const id=await finishedRun(root,svg);
    for(const entries of [[],['--pass','Valid SVG'],['--maybe','Valid SVG','Evidence'],['--pass','Valid SVG',' '],['--pass','Same','One','--fail','same','Two']]){
      const review=await cli(root,'review',id,...entries);
      expect(review.code).toBe(1);expect(review.stderr.trim().length).toBeGreaterThan(0);
    }
    expect(storedReviews(root)).toEqual([]);
  });
});
