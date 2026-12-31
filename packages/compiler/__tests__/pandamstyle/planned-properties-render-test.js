/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #582: the planned properties in Chromium, against the same requests as plain
 * CSS (`planned-cases.js`).
 *
 * Each case has another value of its property in a lower layer, and the page
 * records the boxes and the computed value. So a case where the compiler loses
 * the declaration shows the other value: the last sheet has no rule of the
 * compiler, and every case must differ from its plain CSS with it.
 *
 * `PMS_PLANNED_CASES` widens the seeded combinations (60 by default), and
 * `PMS_PLANNED_SEED` chooses others.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadCompiler } = require('./session-helpers');
const planned = require('./planned-cases');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const COUNT = Number(process.env.PMS_PLANNED_CASES ?? 60);
const { OTHER, SECOND, VALUES } = planned;
const CASES = [...planned.CASES, ...planned.RECORD_CASES];
const SYSTEM = 'planned-render';

/** The value of `read()` in a page. */
function inBrowser(html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-planned-'));
  try {
    const job = path.join(dir, 'job.json');
    const pages = [{ html, steps: [{ read: 'read()' }] }];
    fs.writeFileSync(job, JSON.stringify({ pages }));
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, job],
      { encoding: 'utf8', timeout: 180000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(
        `#582 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(JSON.parse(child.stdout)[0][0]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const system = compiler.buildDesignSystem({
  systemId: SYSTEM,
  ...planned.DEFINITION,
  resources: planned.resources,
  propertyDomains: planned.APPROVED,
});

// -------------------------------------------------------------- the scenes ---

const WORDS = 'one two three four five six seven eight nine ten eleven twelve';
/** Where the properties of a group act. `X` is the place of the classes. */
const FIXTURES = {
  layout: [
    '<div class="flow"><i class="l"></i><i class="r"></i><div class="X">item</div>' +
      `${WORDS}</div>`,
    `<p class="narrow"><span class="deco X">${WORDS}</span></p>`,
    '<div class="skip X"><b></b></div>',
    '<div class="port X"><b></b></div>',
  ],
  text: [
    '<p class="para X">extra&shy;ordinari&shy;ly inter&shy;nation&shy;al fi 0123 \u6f22\u5b57abc\u6f22\u5b5712\u6f22\u5b57</p>',
    '<div class="big X">Axq<span>pj</span></div>',
  ],
  svg: [
    '<svg width="200" height="160"><defs>' +
      ['arrow', 'dot', 'other']
        .map(
          (id, at) =>
            `<marker id="${id}" markerWidth="${6 + at}" markerHeight="6" overflow="visible"><circle r="${2 + at}"/></marker>`,
        )
        .join('') +
      '<linearGradient id="g" class="X"><stop class="X" offset="0"/><stop offset="1"/></linearGradient>' +
      '<filter id="f"><feFlood class="X" result="a"/><feDiffuseLighting class="X"><feDistantLight azimuth="9" elevation="9"/></feDiffuseLighting></filter></defs>' +
      '<circle class="X"/><ellipse class="X"/><rect class="X" width="50" height="40"/>' +
      '<polyline class="X" points="10,10 60,20 90,70"/><text x="100" y="80">ab<tspan class="X">cd</tspan></text><text class="X">word</text></svg>',
  ],
  effects: [
    '<div class="masked X">masked</div><img class="X" alt="" src="data:,">',
    '<svg width="99" height="99"><mask class="X" id="m"/><rect class="turned X" x="20" y="10" width="30" height="15" stroke-width="4" stroke="red"/></svg>',
  ],
};
const BASE_CSS =
  '.flow{inline-size:200px;font:16px/20px monospace}.flow i{inline-size:30px;block-size:25px}' +
  '.l{float:left}.r{float:right}.narrow{inline-size:120px;font:16px/20px monospace}' +
  '.deco{padding:3px;border:2px solid}.skip{contain:size;position:absolute}' +
  '.para{inline-size:70px;font:16px/24px sans-serif}.big{font:30px/50px serif}' +
  '.masked{mask-image:linear-gradient(red,blue)}.turned{transform-origin:50% 50%;rotate:30deg}' +
  '.port{overflow:scroll;width:90px;height:90px}b{display:block;width:300px;height:300px}';

/** A shorthand, then what is relative to the writing mode, then the sides. */
const rank = (property) => {
  if (
    /^(?:containIntrinsicSize|fontVariant|marker|textBox|WebkitTextStroke)$/.test(
      property,
    )
  )
    return 0;
  return /(Inline|Block)Size$/.test(property) ? 1 : 2;
};
const ordered = (requests) =>
  [...requests].sort((a, b) => rank(a.property) - rank(b.property));
const plainOf = (requests) =>
  ordered(requests)
    .map(({ css, text }) => `${css}:${text}`)
    .join(';');
const otherOf = (requests) =>
  ordered(requests)
    .map(({ css, property, text }) => {
      const other =
        OTHER[property] === text ? SECOND[property] : OTHER[property];
      return `${css}:${other}`;
    })
    .join(';');

const GROUPS = Object.keys(FIXTURES);
const single = CASES.map((own) => ({ group: own.group, requests: [own] }));

function seeded(count) {
  let seed = Number(process.env.PMS_PLANNED_SEED ?? 0x582);
  const pick = (list) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return list[(seed >>> 8) % list.length];
  };
  return Array.from({ length: count }, () => {
    const group = pick(GROUPS);
    const pool = CASES.filter((own) => own.group === group);
    const byName = new Map();
    for (let k = 0; k < 4; k += 1) {
      const own = pick(pool);
      byName.delete(own.property);
      byName.set(own.property, own);
    }
    return { group, requests: [...byName.values()] };
  });
}

/** The same requests, compiled in one mode, as sheets and class names. */
function compiledIn(styleResolution, cases, layers) {
  const { compiled, injected } = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: Object.fromEntries(
      cases.map(({ requests }, i) => [
        `n${i}`,
        Object.fromEntries(requests.map((own) => [own.property, own.value])),
      ]),
    ),
    options: { styleResolution },
  });
  const rules = Object.entries({ ...system.injected, ...injected }).map(
    ([key, { priority, ...rule }]) => [key, rule, priority],
  );
  return {
    classes: cases.map(
      (_, i) =>
        props(JSON.parse(JSON.stringify(toStyleRef(compiled[`n${i}`], SYSTEM))))
          .className,
    ),
    sheets: layers.map((useLayers) =>
      compiler.processStylexRules(rules, { useLayers }),
    ),
  };
}

function measured(cases, runs) {
  const scenes = cases.map(({ group, requests }) => ({
    markup: FIXTURES[group].join(''),
    plain: `.case{${plainOf(requests)}}`,
    other: `@layer other{.case{${otherOf(requests)}}}`,
  }));
  const rootVars = [0, 1].map((at) =>
    Object.entries(VALUES)
      .map(([name, values]) => `${name}:${values[at]}`)
      .join(';'),
  );
  const data = JSON.stringify({
    scenes,
    runs,
    night: system.props(system.themes.night).className,
    read: planned.OWN.map(planned.kebab),
  }).replaceAll('<', '\\u003c');
  return inBrowser(`<!doctype html><meta charset="utf-8">
<style>@layer fixture,other;body{margin:0}@layer fixture{${BASE_CSS}}
.root{${rootVars[0]}}.root.night{${rootVars[1]}}</style>
<style id="other"></style><style id="own"></style><script>
const data=${data};
const byId=id=>document.getElementById(id);
const host=document.createElement('div');document.documentElement.append(document.body??document.createElement('body'));
document.body.append(host);
const FLOWS={ltr:'',rtl:'',rl:'writing-mode:vertical-rl',lr:'writing-mode:vertical-lr'};
const round=v=>Math.round(v*100)/100;
const rect=r=>[r.x,r.y,r.width,r.height].map(round).join(',');
function show(markup,names,flow,theme){
  host.innerHTML='<div class="root '+theme+'" dir="'+(flow==='rtl'?'rtl':'ltr')+'" style="'+FLOWS[flow]+'">'+markup.replaceAll('X','case '+names)+'</div>';
  const out=[];
  for(const element of host.querySelectorAll('.root *'))
    out.push([...element.getClientRects()].map(rect).join(' ')+' '+element.clientWidth+' '+element.clientHeight);
  for(const element of host.querySelectorAll('.case')){
    const style=getComputedStyle(element);
    out.push(data.read.map(name=>name+':'+style.getPropertyValue(name)).join('|'));
  }
  return out.join('\\n');
}
const views=(scene,names,theme)=>Object.keys(FLOWS).flatMap(flow=>['','night'].map(at=>show(scene.markup,names,flow,at&&at+' '+theme)));
function read(){
  const wrong=[];let compared=0;const silent=[];const count={};
  const plain=data.scenes.map(scene=>{
    byId('other').textContent=scene.other;byId('own').textContent=scene.plain;
    return views(scene,'','');
  });
  // No rule of the compiler: each case must be seen to differ.
  byId('own').textContent='';
  data.scenes.forEach((scene,index)=>{
    byId('other').textContent=scene.other;
    if(views(scene,'','').some((text,at)=>text===plain[index][at])) silent.push(index);
  });
  data.runs.forEach((run,at)=>{for(const text of run.sheets){
    byId('own').textContent=text;
    data.scenes.forEach((scene,index)=>{
      if(run.classes[index]==null) return;
      byId('other').textContent=scene.other;
      views(scene,run.classes[index],data.night).forEach((found,view)=>{
        compared+=1;
        if(found!==plain[index][view]&&wrong.length<2000){
          const a=found.split('\\n'),b=plain[index][view].split('\\n');
          const line=a.findIndex((text,k)=>text!==b[k]);
          const x=a[line].split('|'),y=b[line].split('|');const k=x.findIndex((t,n)=>t!==y[n]);
          wrong.push({index,run:at,view,own:x[k],plain:y[k]});
        }
      });
    });
  }});
  return JSON.stringify({compared,wrong,silent});
}
</script>`);
}

// ---------------------------------------------------------------- the tests ---

const cases = [...single, ...seeded(COUNT)];
let found;
beforeAll(() => {
  found = measured(cases, [
    compiledIn('property-specificity', cases, [true, false]),
  ]);
}, 180000);

const about = (isOwn) =>
  found.wrong
    .filter(({ index }) => isOwn(cases[index]))
    .slice(0, 5)
    .map((own) => ({ ...own, case: plainOf(cases[own.index].requests) }));
const isOne = ({ requests }, property) =>
  requests.length === 1 && requests[0].property === property;

test.each(planned.OWN)(
  '%s renders as its plain CSS, and its loss is seen',
  (property) => {
    const own = cases.filter((one) => isOne(one, property));
    expect(own.length).toBeGreaterThan(0);
    expect(about((one) => isOne(one, property))).toEqual([]);
    // Without a rule of the compiler, each case differs in each view.
    expect(
      found.silent
        .filter((index) => isOne(cases[index], property))
        .map((index) => plainOf(cases[index].requests)),
    ).toEqual([]);
  },
);

test('several of them on one element render as the plain CSS', () => {
  expect(about(({ requests }) => requests.length > 1)).toEqual([]);
  // Two sheets, four flows, two themes.
  expect(found.compared).toBe(cases.length * 16);
  process.stdout.write(
    `planned: ${cases.length} cases, ${found.compared} layouts\n`,
  );
});
