import { DatabaseSync } from 'node:sqlite'

/** Only the four public metadata fields are indexed. Split Han characters for substring discovery. */
function terms(s:string){return s.normalize('NFKC').toLowerCase().match(/\p{Script=Han}|[[\p{L}\p{N}]--\p{Script=Han}]+/gv) ?? []}
export class SkillCatalogIndex {
  private readonly db:DatabaseSync
  constructor(path=':memory:') {
    this.db=new DatabaseSync(path)
    try{this.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS catalog_fts USING fts5(id UNINDEXED,name UNINDEXED,description UNINDEXED,tags UNINDEXED,tokens)`)}catch(err){this.db.close();throw err}
  }
  rebuild(facts:readonly {name:string;description:string;group:string}[]) {
    this.db.exec('BEGIN')
    try {
      this.db.exec('DELETE FROM catalog_fts')
      const insert=this.db.prepare('INSERT INTO catalog_fts VALUES(?,?,?,?,?)')
      for(const f of facts) insert.run(f.name,f.name,f.description,JSON.stringify([f.group]),terms([f.name,f.description,f.group].join(' ')).join(' '))
      this.db.exec('COMMIT')
    } catch(err){this.db.exec('ROLLBACK');throw err}
  }
  search(query:string,limit=20,offset=0,category?:string){
    const words = terms(query.slice(0, 256)).slice(0, 32)
    const conditions: string[] = [], params: string[] = []
    if (words.length) {
      conditions.push('catalog_fts MATCH ?')
      params.push(words.map(word => `"${word}"`).join(' AND '))
    }
    if (category) {
      conditions.push('EXISTS (SELECT 1 FROM json_each(catalog_fts.tags) WHERE value = ?)')
      params.push(category)
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    const order = words.length ? 'rank,id' : 'name,id'
    const rows = this.db.prepare(`SELECT id,name,description,tags FROM catalog_fts ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, Math.max(1, Math.min(100, Math.trunc(limit) || 20)), Math.max(0, Math.trunc(offset) || 0))
    return rows.map(r => ({id:String(r.id), name:String(r.name), description:String(r.description), tags:JSON.parse(String(r.tags)) as string[]}))
  }
  close(){this.db.close()}
}
