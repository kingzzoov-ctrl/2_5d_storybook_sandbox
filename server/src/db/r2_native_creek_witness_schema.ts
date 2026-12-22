/** Exact original native roots for the new own C1 water-meter witness only. */
import type { SqlConnection } from './driver.sqlite.ts';
import { readSchemaSql } from './repo.ts';

export function exactOriginalCreekWitnessTable(db:SqlConnection,name:string,ddl:string,strict:boolean,index:boolean):boolean {
  try{
    if(!/^[a-z0-9_]+$/.test(name))return false;
    const key='sqlite_autoindex_'+name+'_1';
    const select='name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? OR name COLLATE NOCASE=?';
    const rows=db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE '+select,[name,name,key]);
    const table=rows.find(r=>r.name===name&&r.tbl_name===name&&r.type==='table');
    const declared=db.all(`PRAGMA main.table_list('${name}')`,[]), one=declared[0];
    const schema=(v:string)=>v.replace(/\r\n/g,'\n').trim().replace(/;$/,'')
      .replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
    return rows.length===(index?2:1)&&declared.length===1&&one?.name===name&&one.schema==='main'&&
      one.type==='table'&&one.strict===Number(strict)&&one.wr===0&&typeof table?.sql==='string'&&
      schema(table.sql)===schema(ddl)&&(!index||rows.some(r=>r.name===key&&r.tbl_name===name&&r.type==='index'&&r.sql===null));
  }catch{return false;}
}

/** The baseline schema is read once when this action pins its idle native root. */
export function pinOriginalCreekWitnessFile(db:SqlConnection):((inside:boolean)=>boolean)|null {
  try {
    if(db.isTransactionActive?.()!==false||db.nativeTransactionStatusSupported!==true)return null;
    const main=db.all('PRAGMA database_list',[]).filter(r=>r.name==='main'), file=main[0]?.file;
    if(main.length!==1||typeof file!=='string'||!file||file===':memory:')return null;
    const users=readSchemaSql().replace(/\r\n/g,'\n').match(/^CREATE TABLE IF NOT EXISTS users \(\n[\s\S]*?^\);/m)?.[0];
    if(users===undefined)return null;
    const current=(inside:boolean)=>{
      try{
        if(db.isTransactionActive?.()!==inside||db.nativeTransactionStatusSupported!==true||
           db.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||db.get('PRAGMA writable_schema',[])?.writable_schema!==0||
           db.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0)return false;
        const names=db.all('PRAGMA database_list',[]);
        return names.filter(r=>r.name==='main'&&r.file===file).length===1&&
          names.every(r=>r.name==='main'||r.name==='temp')&&db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined&&
          exactOriginalCreekWitnessTable(db,'users',users,false,true)&&db.isTransactionActive?.()===inside;
      }catch{return false;}
    };
    return current(false)?current:null;
  }catch{return null;}
}
