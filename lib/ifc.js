// Reading an IFC file (the open BIM standard, ISO 10303-21 "STEP" text): how many walls, slabs, columns ... the model
// has, and the sum of their base quantities (volume, area, length). No 3D geometry is computed: the numbers come from
// the quantity sets the BIM program wrote into the file (IfcElementQuantity, e.g. "Qto_WallBaseQuantities").
//
// An IFC file is a list of numbered lines ("instances"), for example
//   #120= IFCWALL('2O2Fr$t4X7Zf8NOew3FLOH',#5,'Wall 1',$,$,#130,#140,$,.STANDARD.);
//   #300= IFCQUANTITYVOLUME('NetVolume',$,$,12.6,$);
//   #310= IFCELEMENTQUANTITY('1x...',#5,'Qto_WallBaseQuantities',$,$,(#300,#301));
//   #320= IFCRELDEFINESBYPROPERTIES('3y...',#5,$,$,(#120),#310);   <- wall #120 has the quantities of #310
// The file is read in pieces (a stream), so a big model doesn't need to be in memory as one text.
const fs = require('fs');

// The kinds of building elements that are counted, and the label shown for each (several IFC types can share one).
const GROUPS = {
  IFCWALL: 'Walls', IFCWALLSTANDARDCASE: 'Walls', IFCWALLELEMENTEDCASE: 'Walls',
  IFCCURTAINWALL: 'Curtain walls',
  IFCSLAB: 'Slabs', IFCSLABSTANDARDCASE: 'Slabs', IFCSLABELEMENTEDCASE: 'Slabs',
  IFCCOLUMN: 'Columns', IFCCOLUMNSTANDARDCASE: 'Columns',
  IFCBEAM: 'Beams', IFCBEAMSTANDARDCASE: 'Beams',
  IFCFOOTING: 'Footings',
  IFCPILE: 'Piles',
  IFCSTAIR: 'Stairs', IFCSTAIRFLIGHT: 'Stairs',
  IFCRAMP: 'Ramps', IFCRAMPFLIGHT: 'Ramps',
  IFCROOF: 'Roofs',
  IFCDOOR: 'Doors', IFCDOORSTANDARDCASE: 'Doors',
  IFCWINDOW: 'Windows', IFCWINDOWSTANDARDCASE: 'Windows',
  IFCRAILING: 'Railings',
  IFCPLATE: 'Plates', IFCPLATESTANDARDCASE: 'Plates',
  IFCMEMBER: 'Members', IFCMEMBERSTANDARDCASE: 'Members',
  IFCCOVERING: 'Coverings',
  IFCREINFORCINGBAR: 'Reinforcing bars', IFCREINFORCINGMESH: 'Reinforcing mesh',
  IFCPIPESEGMENT: 'Pipes', IFCDUCTSEGMENT: 'Ducts', IFCCABLESEGMENT: 'Cables',
};
// The order of the groups in the table (structure first, then the rest).
const GROUP_ORDER = ['Footings', 'Piles', 'Slabs', 'Columns', 'Beams', 'Walls', 'Curtain walls', 'Stairs', 'Ramps', 'Roofs',
  'Members', 'Plates', 'Reinforcing bars', 'Reinforcing mesh', 'Doors', 'Windows', 'Railings', 'Coverings', 'Pipes', 'Ducts', 'Cables'];

// Which quantity to use when an element has several of one kind (net before gross).
const PREFER = {
  volume: ['NetVolume', 'GrossVolume'],
  area: ['NetSideArea', 'NetArea', 'NetFootprintArea', 'GrossSideArea', 'GrossArea', 'GrossFootprintArea', 'OuterSurfaceArea'],
  length: ['Length', 'NetLength', 'GrossLength'],
};
const QUANTITY_KIND = { IFCQUANTITYVOLUME: 'volume', IFCQUANTITYAREA: 'area', IFCQUANTITYLENGTH: 'length' };

// SI prefixes (IFCSIUNIT) and common imperial units (IFCCONVERSIONBASEDUNIT) -> metres.
const PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1,
  DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };
const IMPERIAL = { FOOT: 0.3048, INCH: 0.0254, YARD: 0.9144, 'SQUARE FOOT': 0.09290304, 'SQUARE INCH': 0.00064516,
  'SQUARE YARD': 0.83612736, 'CUBIC FOOT': 0.028316846592, 'CUBIC INCH': 0.000016387064, 'CUBIC YARD': 0.764554857984 };
const UNIT_KIND = { LENGTHUNIT: 'length', AREAUNIT: 'area', VOLUMEUNIT: 'volume' };
const POWER = { length: 1, area: 2, volume: 3 };

// Only these instance types are kept while reading; everything else (geometry, owner history ...) is skipped.
const WANTED = new Set([...Object.keys(GROUPS), ...Object.keys(QUANTITY_KIND),
  'IFCELEMENTQUANTITY', 'IFCRELDEFINESBYPROPERTIES', 'IFCPROJECT', 'IFCBUILDINGSTOREY',
  'IFCSIUNIT', 'IFCCONVERSIONBASEDUNIT', 'IFCUNITASSIGNMENT']);

// ---------- Reading the text ----------

// Split the arguments of one instance, e.g. "'a',$,(#1,#2),.T.,IFCLABEL('x')" into
// ['a', null, ['#1', '#2'], '.T.', ...]. Strings lose their quotes; $ and * become null.
function parseArgs(text) {
  let i = 0;
  function value() {
    while (text[i] === ' ' || text[i] === '\n' || text[i] === '\r' || text[i] === '\t') i += 1;
    const c = text[i];
    if (c === "'") { // a string; '' inside is one quote
      let out = '';
      i += 1;
      while (i < text.length) {
        if (text[i] === "'") {
          if (text[i + 1] === "'") { out += "'"; i += 2; continue; }
          i += 1;
          break;
        }
        out += text[i];
        i += 1;
      }
      return decodeString(out);
    }
    if (c === '(') { // a list
      i += 1;
      const list = [];
      while (i < text.length && text[i] !== ')') {
        list.push(value());
        while (text[i] === ' ' || text[i] === ',' || text[i] === '\n' || text[i] === '\r') i += 1;
      }
      i += 1;
      return list;
    }
    // anything else up to the next , or ): $, *, #12, .ENUM., 12.5, or a typed value like IFCLABEL('x')
    const start = i;
    let depth = 0;
    while (i < text.length && !(depth === 0 && (text[i] === ',' || text[i] === ')'))) {
      if (text[i] === '(') depth += 1;
      else if (text[i] === ')') depth -= 1;
      else if (text[i] === "'") { i += 1; while (i < text.length && !(text[i] === "'" && text[i + 1] !== "'")) i += text[i] === "'" ? 2 : 1; }
      i += 1;
    }
    const raw = text.slice(start, i).trim();
    if (raw === '$' || raw === '*') return null;
    const typed = /^[A-Z0-9_]+\((.*)\)$/s.exec(raw); // IFCLENGTHMEASURE(2.5) -> 2.5
    return typed ? parseArgs(typed[1])[0] : raw;
  }
  const args = [];
  while (i < text.length) {
    args.push(value());
    while (i < text.length && (text[i] === ',' || text[i] === ' ' || text[i] === '\n' || text[i] === '\r')) i += 1;
  }
  return args;
}

// IFC strings write other letters as codes: \X2\00E9\X0\ is "é" (UTF-16 in hex), \X\E9 is one ISO-8859-1 letter.
function decodeString(s) {
  return s
    .replace(/\\X2\\([0-9A-F]+)\\X0\\/gi, (m, hex) => String.fromCharCode(...(hex.match(/.{4}/g) || []).map((h) => parseInt(h, 16))))
    .replace(/\\X\\([0-9A-F]{2})/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\S\\(.)/g, (m, ch) => String.fromCharCode(ch.charCodeAt(0) + 128));
}

const refId = (value) => (typeof value === 'string' && value[0] === '#' ? Number(value.slice(1)) : null);
const enumValue = (value) => (typeof value === 'string' ? value.replace(/\./g, '') : null);

// Read the file statement by statement (a statement ends with ";" outside a string or comment).
// onStatement(text) is called for every one. Returns a promise.
function eachStatement(filePath, onStatement) {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { encoding: 'latin1', highWaterMark: 1 << 20 });
    let current = '';
    let inString = false;
    let inComment = false;
    stream.on('data', (chunk) => {
      let start = 0;
      for (let i = 0; i < chunk.length; i += 1) {
        const c = chunk[i];
        if (inComment) {
          if (c === '/' && chunk[i - 1] === '*') inComment = false;
        } else if (inString) {
          if (c === "'") inString = false; // '' is handled as leaving and entering again
        } else if (c === "'") {
          inString = true;
        } else if (c === '*' && chunk[i - 1] === '/') {
          inComment = true;
        } else if (c === ';') {
          try {
            onStatement(current + chunk.slice(start, i));
          } catch (err) {
            stream.destroy(err); // stop reading; the promise is rejected below ('error')
            return;
          }
          current = '';
          start = i + 1;
        }
      }
      current += chunk.slice(start);
      if (current.length > 50 * 1024 * 1024) stream.destroy(new Error('A statement in the file is far too long.'));
    });
    stream.on('end', resolve);
    stream.on('error', reject);
  });
}

// ---------- The reader ----------

// Read an IFC file. Returns { schema, projectName, storeyCount, groups: [{ group, count, volume, area, length }] }
// with volume in m³, area in m² and length in m (null when the file has no such quantity), or { error }.
async function readIfc(filePath) {
  let isStep = null;     // the file must start with "ISO-10303-21"
  let schema = null;
  const counts = new Map();      // instance id -> group, for every counted element
  const quantities = new Map();  // id -> { kind, name, value, unit }
  const quantitySets = new Map(); // id -> [quantity ids]
  const relations = [];          // [element ids, set id]
  const units = new Map();       // id -> { kind, factor }
  let assigned = null;           // the unit ids of the project (IFCUNITASSIGNMENT)
  let projectName = null;
  let storeyCount = 0;

  try {
    await eachStatement(filePath, (raw) => {
      const text = raw.trim();
      if (isStep === null) {
        isStep = text.startsWith('ISO-10303-21');
        if (!isStep) throw new Error('NOT_IFC');
        return;
      }
      if (!schema && text.startsWith('FILE_SCHEMA')) {
        const m = /'([^']+)'/.exec(text);
        schema = m ? m[1].toUpperCase().slice(0, 20) : null;
        return;
      }
      const m = /^#(\d+)\s*=\s*([A-Z0-9_]+)\s*\(([\s\S]*)\)$/.exec(text);
      if (!m || !WANTED.has(m[2].toUpperCase())) return;
      const id = Number(m[1]);
      const type = m[2].toUpperCase();
      if (GROUPS[type]) { counts.set(id, GROUPS[type]); return; }
      if (type === 'IFCBUILDINGSTOREY') { storeyCount += 1; return; }
      const args = parseArgs(m[3]);
      if (QUANTITY_KIND[type]) {
        const value = Number(args[3]);
        if (Number.isFinite(value)) quantities.set(id, { kind: QUANTITY_KIND[type], name: args[0], value, unit: refId(args[2]) });
      } else if (type === 'IFCELEMENTQUANTITY') {
        quantitySets.set(id, (args[5] || []).map(refId).filter(Boolean));
      } else if (type === 'IFCRELDEFINESBYPROPERTIES') {
        relations.push([(args[4] || []).map(refId).filter(Boolean), refId(args[5])]);
      } else if (type === 'IFCPROJECT') {
        projectName = args[5] || args[2] || null; // LongName, else Name
      } else if (type === 'IFCSIUNIT') {
        const kind = UNIT_KIND[enumValue(args[1])];
        if (kind) units.set(id, { kind, factor: (PREFIX[enumValue(args[2])] || 1) ** POWER[kind] });
      } else if (type === 'IFCCONVERSIONBASEDUNIT') {
        const kind = UNIT_KIND[enumValue(args[1])];
        const factor = IMPERIAL[String(args[2] || '').toUpperCase()];
        if (kind && factor) units.set(id, { kind, factor });
      } else if (type === 'IFCUNITASSIGNMENT') {
        assigned = (args[0] || []).map(refId).filter(Boolean);
      }
    });
  } catch (err) {
    if (err.message === 'NOT_IFC') return { error: 'This is not an IFC file (it should start with "ISO-10303-21").' };
    return { error: `The file could not be read: ${err.message}`.slice(0, 250) };
  }
  if (!isStep) return { error: 'This is not an IFC file (it should start with "ISO-10303-21").' };

  // The project's unit for each kind (metre if the file says nothing).
  const projectFactor = { length: 1, area: 1, volume: 1 };
  for (const [id, unit] of units) {
    if (!assigned || assigned.includes(id)) projectFactor[unit.kind] = unit.factor;
  }

  // Quantities of each element: element id -> { volume: [{ name, value }], area: [...], length: [...] }.
  const perElement = new Map();
  for (const [elementIds, setId] of relations) {
    const set = quantitySets.get(setId);
    if (!set) continue; // a property set (not quantities) or an unknown set
    for (const elementId of elementIds) {
      if (!counts.has(elementId)) continue;
      const bucket = perElement.get(elementId) || { volume: [], area: [], length: [] };
      for (const qid of set) {
        const q = quantities.get(qid);
        if (!q) continue;
        const factor = q.unit && units.get(q.unit) ? units.get(q.unit).factor : projectFactor[q.kind];
        bucket[q.kind].push({ name: q.name, value: q.value * factor });
      }
      perElement.set(elementId, bucket);
    }
  }
  // One value per kind for an element: the preferred name, else nothing (except volume: any volume).
  const pick = (list, kind) => {
    for (const name of PREFER[kind]) {
      const found = list.find((q) => q.name === name);
      if (found) return found.value;
    }
    return kind === 'volume' && list.length ? list[0].value : null;
  };

  const totals = new Map(); // group -> { count, volume, area, length }
  for (const [id, group] of counts) {
    const t = totals.get(group) || { count: 0, volume: null, area: null, length: null };
    t.count += 1;
    const q = perElement.get(id);
    if (q) {
      for (const kind of ['volume', 'area', 'length']) {
        const v = pick(q[kind], kind);
        if (v !== null) t[kind] = (t[kind] || 0) + v;
      }
    }
    totals.set(group, t);
  }
  const groups = [...totals.entries()]
    .sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]))
    .map(([group, t]) => ({ group, ...t }));
  return { schema, projectName: projectName ? String(projectName).slice(0, 255) : null, storeyCount, groups };
}

module.exports = { readIfc, parseArgs, decodeString };
