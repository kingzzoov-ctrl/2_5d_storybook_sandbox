// The two existing dry banks, not an authorization or inter-region transport.
import { ORCHARD_CHAPTER,ORCHARD_MAP,ORCHARD_NODES } from './orchard_valley_scene.ts';
import { CREEK_BAY_GRAYBOX } from './creek_bay_graybox.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from './creek_bay_hydraulics.ts';

const n=CREEK_BAY_GRAYBOX.nodes.find(n=>n.domain==='public'&&n.id==='north-boundary');
const dike=CREEK_BAY_GRAYBOX.nodes.find(n=>n.domain==='public'&&n.id==='north-dike');
if(!n||!dike||n.at[0]!==88||n.at[1]!==0||dike.at[0]!==88||dike.at[1]!==12||
  !CREEK_BAY_GRAYBOX.edges.some(e=>e.id==='R14'&&e.kind==='road'&&!e.closable&&e.from===dike.id&&e.to===n.id)||
  !CREEK_BAY_GRAYBOX.edges.some(e=>e.id==='R09'&&e.kind==='road'&&!e.closable&&e.from==='upper-gate'&&e.to===dike.id))
  throw Error('Cannot register the unchanged Creek north dry path');
export const CREEK_ORCHARD_PADS=Object.freeze({
  creek:Object.freeze({area:'creek-bay',version:CREEK_BAY_HYDRAULIC_MAP_VERSION,crossing:Object.freeze([88,0] as const)}),
  orchard:Object.freeze({area:ORCHARD_CHAPTER,version:ORCHARD_MAP,crossing:ORCHARD_NODES.gate}),
});
export const creekNorthPath=Object.freeze(Array.from({length:13},(_,y)=>Object.freeze([88,y] as const)));
export const orchardDryGatePath=Object.freeze(Array.from({length:7},(_,i)=>Object.freeze([4+i,16] as const)));
