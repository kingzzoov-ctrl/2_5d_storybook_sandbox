import type { SqlConnection } from './driver.sqlite.ts';
export const BOBO_ECON_HEAD='v1_original_bobo_econ_head';
export const BOBO_ECON_DDL="CREATE TABLE "+BOBO_ECON_HEAD+" ("+
  "slot INTEGER PRIMARY KEY CHECK(slot=1),owner_id TEXT NOT NULL,installation TEXT NOT NULL,"+
  "event_count INTEGER NOT NULL CHECK(event_count>=0),state_json TEXT NOT NULL)";
export function boboEconCatalog(raw:SqlConnection):boolean{
  try{
    const t=raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema'+
      ' WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? LIMIT 2',[BOBO_ECON_HEAD,BOBO_ECON_HEAD]);
    const r=t[0];
    return t.length===1&&r?.type==='table'&&r.name===BOBO_ECON_HEAD&&r.tbl_name===BOBO_ECON_HEAD&&
      typeof r.rootpage==='number'&&Number.isSafeInteger(r.rootpage)&&r.rootpage>0&&r.sql===BOBO_ECON_DDL;
  }catch{return false;}
}
