/** Literal server-only scope for a new K8/T1 allocation; not a visit ticket. */
export const PRIVATE_K8_T1_DRY_PAIR='private-k8-t1-dry-cliff-pair@1';
export type K8T1DryScope=Readonly<{revision:typeof PRIVATE_K8_T1_DRY_PAIR;
  ownerId:string;nightRoomId:string;saltRoomId:string}>;
const ownerKey=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const nightKey=/^r2:k8-t1-night:([a-zA-Z0-9._-]{1,88})$/;
const saltKey=/^r2:k8-t1-salt:([a-zA-Z0-9._-]{1,88})$/;

export function selectK8T1DryScope(value:K8T1DryScope):K8T1DryScope|null {
  if(!value)return null;
  const {revision,ownerId,nightRoomId,saltRoomId}=value;
  if(revision!==PRIVATE_K8_T1_DRY_PAIR||typeof ownerId!=='string'||ownerKey.exec(ownerId)?.[0]!==ownerId||
      typeof nightRoomId!=='string'||typeof saltRoomId!=='string')return null;
  const night=nightKey.exec(nightRoomId),salt=saltKey.exec(saltRoomId);
  return night&&salt&&night[0]===nightRoomId&&salt[0]===saltRoomId&&night[1]===salt[1]
    ?Object.freeze({revision,ownerId,nightRoomId,saltRoomId}):null;
}
