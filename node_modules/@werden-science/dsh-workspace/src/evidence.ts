import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-error'

export interface EvidenceBlock { text:string;page:number|null;bbox:number[]|null;kind:string }
export interface SourceAnchor extends EvidenceBlock { anchorId:string;blockId:string;paperId:string;parseId:string;precision:'bbox'|'page'|'text' }
export interface ParseRun { paperId:string;parseId:string;quality:'layout'|'text-only';blocks:EvidenceBlock[];sourceSha256?:string;extractor?:string;parseReason?:string }
export interface MaterialRecord extends SourceAnchor {materialId:string}
export class EvidenceStore {
 readonly #db:DatabaseSync
 constructor(db:DatabaseSync,private transaction:<T>(cb:()=>T)=>T){this.#db=db;db.exec(`
 CREATE TABLE IF NOT EXISTS parse_runs(id TEXT PRIMARY KEY,paper TEXT NOT NULL REFERENCES paper(id),quality TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS parse_source_metadata(parse TEXT PRIMARY KEY REFERENCES parse_runs(id), source_sha256 TEXT NOT NULL, extractor TEXT NOT NULL, parse_reason TEXT);
 CREATE INDEX IF NOT EXISTS parse_source_sha ON parse_source_metadata(source_sha256);
 CREATE TABLE IF NOT EXISTS blocks(id TEXT PRIMARY KEY,parse TEXT NOT NULL REFERENCES parse_runs(id),position INTEGER NOT NULL,doc TEXT NOT NULL,UNIQUE(parse,position));
 CREATE TABLE IF NOT EXISTS anchors(id TEXT PRIMARY KEY,block TEXT NOT NULL UNIQUE REFERENCES blocks(id));
 CREATE TABLE IF NOT EXISTS materials(id TEXT PRIMARY KEY,anchor TEXT NOT NULL UNIQUE REFERENCES anchors(id));
 CREATE VIRTUAL TABLE IF NOT EXISTS material_fts USING fts5(id UNINDEXED,terms,tokenize='trigram');`)
 if (!db.prepare('PRAGMA table_info(parse_source_metadata)').all().some(c => c.name === 'parse_reason')) db.exec('ALTER TABLE parse_source_metadata ADD COLUMN parse_reason TEXT')
 }
 saveParse(input:ParseRun){return this.transaction(()=>{
  const {paperId,parseId,quality,blocks}=input
  if(!parseId||!['layout','text-only'].includes(quality)||!blocks.length||blocks.length>100000)throw new HarnessError('无效的解析记录','INVALID_PARSE')
  if(this.readParse(parseId))throw new HarnessError('解析版本不可覆盖','VERSION_CONFLICT')
  this.#db.prepare('INSERT INTO parse_runs VALUES(?,?,?)').run(parseId,paperId,quality)
   if (input.sourceSha256 !== undefined || input.extractor !== undefined || input.parseReason !== undefined) {
     if (!/^[0-9a-f]{64}$/.test(input.sourceSha256 ?? '') || !input.extractor?.trim()) throw new HarnessError('缺少有效解析来源', 'INVALID_PARSE_SOURCE')
     if (input.parseReason !== undefined && !/^[A-Z][A-Z0-9_]{1,63}$/.test(input.parseReason)) throw new HarnessError('解析降级原因必须是错误码', 'INVALID_PARSE_REASON')
     this.#db.prepare('INSERT INTO parse_source_metadata(parse,source_sha256,extractor,parse_reason) VALUES(?,?,?,?)').run(parseId,input.sourceSha256!,input.extractor,input.parseReason ?? null)
   }
  for(const [i,block] of blocks.entries()){
   if(typeof block.text!=='string'||(block.page!==null&&(!Number.isSafeInteger(block.page)||block.page<1))||block.bbox!==null&&(quality==='text-only'||block.page===null||block.bbox.length!==4||!block.bbox.every(Number.isFinite)))throw new HarnessError('无效页码或定位框','INVALID_ANCHOR')
   const blockId=randomUUID(),anchorId=randomUUID(),doc:SourceAnchor={...block,anchorId,blockId,parseId,paperId,precision:block.bbox?'bbox':block.page?'page':'text'}
   this.#db.prepare('INSERT INTO blocks VALUES(?,?,?,?)').run(blockId,parseId,i,JSON.stringify(doc));this.#db.prepare('INSERT INTO anchors VALUES(?,?)').run(anchorId,blockId)
   const materialId=randomUUID();this.#db.prepare('INSERT INTO materials VALUES(?,?)').run(materialId,anchorId);this.#db.prepare('INSERT INTO material_fts VALUES(?,?)').run(materialId,block.text.normalize('NFKC').toLowerCase())
  }return this.readParse(parseId)!
 })}
 anchors(parseId:string):SourceAnchor[]{return this.#db.prepare('SELECT doc FROM blocks WHERE parse=? ORDER BY position').all(parseId).map(r=>JSON.parse(String(r.doc)))}
 readParse(parseId:string){const r=this.#db.prepare('SELECT * FROM parse_runs WHERE id=?').get(parseId);return r?{paperId:String(r.paper),parseId,quality:String(r.quality),blocks:this.anchors(parseId)}:undefined}
 anchor(anchorId:string):SourceAnchor|undefined{const r=this.#db.prepare('SELECT doc FROM anchors a JOIN blocks b ON a.block=b.id WHERE a.id=?').get(anchorId);return r?JSON.parse(String(r.doc)):undefined}
 getMaterial(materialId:string):MaterialRecord|undefined{const r=this.#db.prepare('SELECT anchor FROM materials WHERE id=?').get(materialId);const a=r&&this.anchor(String(r.anchor));return a?{...a,materialId}:undefined}
 materialsForParse(parseId:string):MaterialRecord[]{return this.#db.prepare('SELECT m.id AS materialId, b.doc AS doc FROM materials m JOIN anchors a ON m.anchor=a.id JOIN blocks b ON a.block=b.id WHERE b.parse=? ORDER BY b.position').all(parseId).map(r=>({...(JSON.parse(String(r.doc)) as SourceAnchor),materialId:String(r.materialId)}))}
 parseForSource(paperId: string, sha256: string): {parseId: string; extractor: string; parseReason?: string} | undefined {
   const row = this.#db.prepare(`SELECT p.id, m.extractor, m.parse_reason FROM parse_source_metadata m JOIN parse_runs p ON p.id=m.parse
     WHERE p.paper=? AND m.source_sha256=? ORDER BY p.rowid DESC LIMIT 1`).get(paperId, sha256)
   return row ? {parseId: String(row.id), extractor: String(row.extractor), ...(typeof row.parse_reason === 'string' ? {parseReason: row.parse_reason} : {})} : undefined
 }
 hasParseForPaper(paperId:string):boolean{return Boolean(this.#db.prepare('SELECT 1 FROM parse_runs WHERE paper=? LIMIT 1').get(paperId))}
 latestParseForPaper(paperId:string):{parseId:string;quality:string;anchorCount:number}|undefined{
  const row=this.#db.prepare('SELECT id, quality FROM parse_runs WHERE paper=? ORDER BY rowid DESC LIMIT 1').get(paperId)
  if(!row)return undefined
  const parseId=String(row.id)
  const count=this.#db.prepare('SELECT COUNT(*) AS n FROM blocks WHERE parse=?').get(parseId)
  return {parseId,quality:String(row.quality),anchorCount:Number(count?.n??0)}
 }
 searchMaterials(query:string,limit=20):MaterialRecord[]{const q=query.trim().normalize('NFKC').toLowerCase(),fts=[...q].length>=3;return this.#db.prepare(`SELECT id FROM material_fts WHERE ${fts?'material_fts MATCH ?':'instr(terms,?)>0'} ORDER BY ${fts?'rank,':''}id LIMIT ?`).all(fts?'"'+q.replaceAll('"','""')+'"':q,Math.min(100,Math.max(1,Math.trunc(limit)))).map(r=>this.getMaterial(String(r.id))!)}
 /** Preselect by the caller's domain filters, then combine exact token hits with semantic-only candidates. */
 searchCandidates(query: string, allowed?: ReadonlySet<string>, metadata?: ReadonlyMap<string, string>): { id: string; coverage: number }[] {
   const words = [...new Set(query.normalize('NFKC').toLowerCase().trim().split(/\s+/u).filter(Boolean))]
   const counts = new Map<string, number>()
   if (allowed) {
     for (const id of allowed) counts.set(id, 0)
   } else {
     for (const row of this.#db.prepare('SELECT id FROM materials').iterate()) counts.set(String(row.id), 0)
   }
   const shortTerm = this.#db.prepare('SELECT id FROM material_fts WHERE instr(terms, ?) > 0')
   const trigram = this.#db.prepare('SELECT id FROM material_fts WHERE material_fts MATCH ?')
   for (const word of words) {
     const matches = new Set<string>()
     const rows = [...word].length < 3 ? shortTerm.iterate(word) : trigram.iterate('"' + word.replaceAll('"', '""') + '"')
     for (const row of rows) if (counts.has(String(row.id))) matches.add(String(row.id))
     if (metadata) for (const [id, text] of metadata) if (counts.has(id) && text.includes(word)) matches.add(id)
     for (const id of matches) counts.set(id, counts.get(id)! + 1)
   }
   return [...counts].map(([id, hits]) => ({ id, coverage: words.length ? hits / words.length : 0 }))
 }
 stats():{parsedPaperCount:number;anchorCount:number}{const p=this.#db.prepare('SELECT COUNT(DISTINCT paper) AS n FROM parse_runs').get();const a=this.#db.prepare('SELECT COUNT(*) AS n FROM anchors').get();return {parsedPaperCount:Number(p?.n??0),anchorCount:Number(a?.n??0)}}
}
