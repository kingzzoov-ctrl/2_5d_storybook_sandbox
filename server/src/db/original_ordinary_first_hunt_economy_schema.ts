/** Exact private Growth table only. Creation belongs to the native File
 * installation root, never a generic migration or a caller-read path. */
import type { SqlConnection } from './driver.sqlite.ts';

export const GROWTH_ECON_HEAD='v1_first_hunt_econ_head';
const DDL='CREATE TABLE '+GROWTH_ECON_HEAD+' (slot INTEGER PRIMARY KEY CHECK(slot=1), owner_id TEXT NOT NULL, '+
  'installation TEXT NOT NULL, event_count INTEGER NOT NULL CHECK(event_count>=0), state_json TEXT NOT NULL) STRICT';
export const GROWTH_ECON_DDL=Object.freeze([DDL]);
export function growthEconCatalog(raw:SqlConnection):boolean{
  try{
    const rows=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name=? OR tbl_name=?',
      [GROWTH_ECON_HEAD,GROWTH_ECON_HEAD]);
    const r=rows[0];
    return rows.length===1&&r?.type==='table'&&r.name===GROWTH_ECON_HEAD&&r.tbl_name===GROWTH_ECON_HEAD&&r.sql===DDL;
  }catch{return false;}
}
