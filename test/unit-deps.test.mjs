//規則帳本: sgud/rule/rulebook.md R34: src實際載入之外部套件與package.json之dependencies一致
import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { isBuiltin } from 'module'
import { fileURLToPath } from 'url'
import { parse } from 'acorn'


let ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')


//ALLOW, 列於dependencies而src不載入者, 各附理由
let ALLOW = {
    '@hapi/inert': '使用端於自己之hapi伺服器提供靜態檔案時註冊所用, 本套件自己不載入',
}


//specsOf, 一段程式內全部載入之來源(import、export from、import()、require()); 來源不是字串常值者為null
function specsOf(text) {
    let rs = []
    let read = (o) => rs.push(o && o.type === 'Literal' && typeof o.value === 'string' ? o.value : null)
    let walk = (o) => {
        if (Array.isArray(o)) {
            o.forEach(walk)
            return
        }
        if (o === null || typeof o !== 'object') {
            return
        }
        if (['ImportDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(o.type) || (o.type === 'ExportNamedDeclaration' && o.source)) {
            read(o.source)
        }
        if (o.type === 'CallExpression' && o.callee.type === 'Identifier' && o.callee.name === 'require') {
            read(o.arguments[0])
        }
        Object.values(o).forEach(walk)
    }
    walk(parse(text, { ecmaVersion: 'latest', sourceType: 'module' }))
    return rs
}


//pkgOf, 載入來源之套件名稱, 相對路徑與Node.js內建模組為null
function pkgOf(spec) {
    if (/^[./]/.test(spec) || isBuiltin(spec)) {
        return null
    }
    return spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
}


//readJson, 讀取套件之package.json
function readJson(...segs) {
    return JSON.parse(fs.readFileSync(path.join(ROOT, ...segs, 'package.json'), 'utf8'))
}


describe('unit-deps: package.json lists what src loads', function() {

    let files = fs.readdirSync(path.join(ROOT, 'src'), { recursive: true }).filter((f) => f.endsWith('.mjs'))
    let specs = files.flatMap((f) => specsOf(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')))
    let used = [...new Set(specs.map((v) => (v === null ? 'not a literal' : pkgOf(v))).filter((v) => v !== null))].sort()
    let deps = readJson().dependencies

    it('the scan sees every form of loading, and no comment or text', function() {
        let text = [
            '//import x from "c1"', '/* import x from "c2" */', 'let s = "import x from \'c3\'"',
            'import a from "a1"', 'import "a2/x.js"', 'export * from "@s/a3/y.mjs"', 'export { b } from "a4"', 'export let c = 1',
            'let f = async () => [await import("a5"), require("a6"), import(s)]', 'import fs from "fs"', 'import n from "node:net"', 'import r from "./r.mjs"',
        ].join('\n')
        assert.deepEqual(specsOf(text), ['a1', 'a2/x.js', '@s/a3/y.mjs', 'a4', 'a5', 'a6', null, 'fs', 'node:net', './r.mjs'])
        assert.deepEqual(['a2/x.js', '@s/a3/y.mjs', 'fs', 'node:net', './r.mjs'].map(pkgOf), ['a2', '@s/a3', null, null, null])
        assert.ok(files.length >= 2 && used.includes('wsemi'))
    })

    it('every package loaded by src is listed in dependencies, or is brought in by an own package that is', function() {
        let own = Object.keys(deps).filter((k) => k === 'wsemi' || k.startsWith('w-'))
        let brought = own.flatMap((k) => Object.keys(readJson('node_modules', k).dependencies))
        assert.deepEqual(used.filter((k) => !Object.hasOwn(deps, k) && !brought.includes(k)), [])
    })

    it('every package listed in dependencies is loaded by src, except the ones below, each with its reason', function() {
        assert.deepEqual(Object.keys(deps).filter((k) => !used.includes(k)).sort(), Object.keys(ALLOW).sort())
    })

})
