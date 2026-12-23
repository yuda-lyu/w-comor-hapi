# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

本套件為以HTTP溝通前後端並映射函數之RPC套件(伺服器端`src/WComorHapiServer.mjs`、使用者端`src/WComorHapiClient.mjs`).

## 規則總表

| 規則 | 要求 | 狀態 | 測試 | 盤點指令 |
|---|---|---|---|---|
| R1 | opt 一律以 wsemi `getOptReader` 讀取:只讀自有屬性、每鍵一次、不複製 opt(外部 hapi 伺服器不可深拷貝)、不寫回呼叫端 opt | 已套(Server 8 鍵:port、serverHapi、apiName、routes、authenticate、filterFuncs、onClientChange、funcs;Client 4 鍵:token(嚴格,先讀,R14)、url、error、reconn;另 `debug`、`funLog` 由 `getOptReader` 自身讀取,兩端皆適用) | api-server「opt is never written」「accepts an external Hapi server…」;api-client「an empty frozen opt works」 | Grep `cloneDeep` 於 `src/` 須為 0;Grep `opt\.[A-Za-z]+ =` 於 `src/` 須為 0 |
| R2 | 綁定埠 `port` 為安全相關:未給取 8080,給了而無效(非 1~65535 之整數)即拋 `invalid opt.port: must be an integer from 1 to 65535`,不取預設;不分是否傳入 `serverHapi` 皆驗 | 已套 | api-server「port … is rejected」「a valid port is used as an integer」「port not given」 | Grep `strictInt` 於 `src/` 須含 `'port'` |
| R3 | `serverHapi` 保留參照:真值而無 `route` 函數即拋 `invalid opt.serverHapi: must be a hapi server object`;假值視為未給;傳入時不呼叫 `Hapi.server`、不使用 `opt.routes` | 已套 | api-server「WComorHapiServer(external server only)」 | Grep `Hapi.server` 於 `src/` 須只在 `startServer` 內 |
| R4 | 驗證函數 `authenticate` 之拋錯、reject 一律視為不通過(fail-closed),不留懸置請求、不產生 unhandled rejection;非 Promise 之回傳值依真假值判定 | 已套 | api-server「authenticate: reject, throw, non-Promise (CH8)」 | Grep `\.then\(` 於 `src/WComorHapiServer.mjs` 內不得出現於驗證路徑 |
| R5 | 可用函數名單依 token 計算,不共用:每次 `getFuncs` 與每次呼叫皆呼叫 `filterFuncs(token, 全部名稱之複本)`,呼叫時須同時在 `funcs` 與該 token 之名單內;非陣列結果視為無可用函數,只保留為真實函數名稱之字串元素 | 已套 | api-server「filterFuncs is per token (CH10)」 | Grep `^    funcs = ` 於 `src/WComorHapiServer.mjs` 須為 0(`funcs` 只於建立時以 `let funcs` 賦值一次) |
| R6 | 函數名稱判定先 `isestr(func)` 再以 `funcs.includes(func)`(不以 `arrHas`:wsemi `arrHas` 把陣列輸入當集合);只開放 `opt.funcs`(一般物件)之函數成員,於建立時淺層複本,呼叫時 `fo[func](input)` 使 `this` 為含全部成員之物件 | 已套 | api-server「func name check (CH9)」、「opt.funcs reading (CH7)」、「function keeps `this`…」 | Grep `arrHas` 於 `src/` 須為 0 |
| R7 | 伺服器端函數拋錯或 reject:回 HTTP 200 與 `output: cvErr(err)`(wsemi `cvErr`,四套件一致,不自寫轉換:`{ err, name?, code? }`,`err` 恆為非空字串、`name`/`code` 只在錯誤時可能有、`code` 只收有限數字或非空字串、憑證遮蔽、函數為 `[Function]`、不含 stack 與 cause、永不拋錯;`cvErr` 自 wsemi 1.9.122 起才有,`package.json` 之 wsemi 下限須 ≥ 1.9.122)、`reject: true`;`getAllowedFuncs`(含 `filterFuncs` 拋錯)同此處置;使用者端見 `data.reject === true` 即以該 `output` reject;請求夾帶之 `reject` 欄位於 `execFunction` 開頭清除,只有真正之失敗才設定 | 已套 | api-server「function throws or rejects (CH9)」(含各種拋出值)、「error replies through cvErr」、「client resolves results, and rejects…」;api-client「call result (function rejection)」 | Grep `cvErr\(` 於 `src/WComorHapiServer.mjs` 須只在函數失敗之 catch;Grep `packErr` 於 `src/` 須為 0 |
| R8 | 回應中之錯誤訊息為固定詞彙,不回顯 token、函數名稱與請求內容:`can not find function`(2026-12-07 主控裁示與同族套件一致,原 `can not find func`)、`can not authenticate token`、`can not serialize output`(R13;同族四套件逐字相同)(IN K9、V20) | 已套 | api-server「the not found message does not echo…」「resolve(false) is denied…」 | Grep `\$\{token\}|\$\{func\}` 於 `src/` 須為 0 |
| R9 | 使用者端收到之 `funcs` 須為陣列(`isarr`,允許空陣列),否則呼叫 `opt.error('no funcs')` 並重連 | 已套 | api-client「funcs binding (CH2)」 | Grep `haskey` 於 `src/` 須為 0 |
| R10 | 傳給 `onClientChange(clients, opt)` 之 `opt` 為呼叫端 opt 之淺層複本並帶入生效之 `port`、`apiName`、`routes`;僅在給了 `onClientChange` 時才複製,複製時 opt 內有拋錯之存取器(getter)者改為只帶生效之三鍵 | 已套 | api-server「onClientChange gets (clients, opt)…」「an opt key whose getter throws…」 | Grep `Object.assign({}, opt)` 於 `src/` 須只一處且在 `try` 內 |
| R11 | `authenticate`、`filterFuncs` 為安全相關鍵(取預設即不驗證、不過濾而 fail-open):給了而非函數(含 `false`、`0`、`''`、物件、陣列、存取器拋錯)即於建構時拋 `invalid opt.authenticate: must be a function`/`invalid opt.filterFuncs: must be a function`(固定訊息、不帶值;依 IN K3 之安全相關例外、V19、V20);`undefined`、`null` 為未給;`debug: true` 亦拒;先於任何啟動或掛載(傳入 `serverHapi` 時不掛任何路由) | 已套 | api-server「authenticate … is rejected with a fixed message…」「… whose getter throws…」「… even with opt.debug=true…」「…also when serverHapi is given…」「… undefined, null and missing mean not given…」 | Grep `rd\.strict\(` 於 `src/WComorHapiServer.mjs` 須含 `'authenticate'`、`'filterFuncs'`;`rd\('authenticate'`、`rd\('filterFuncs'` 須為 0 |
| R12 | 執行期失敗不拋出、不成為 unhandled rejection、不使行程結束、不影響請求:伺服器啟動失敗(`startServer()` 之拒絕:埠被占用、`routes` 無效、`Hapi.server` 拋錯)與 `onClientChange` 之拋錯或回傳之 rejection,一律經 `report(reason, what, err)` 回報——`opt.funLog` 為函數則 `funLog(msg, { fn, reason })`,否則 `console.warn(msg)`(不以 `opt.debug` 為條件);`msg` 為 `[w-comor-hapi WComorHapiServer] <server start\|onClientChange> failed <getDiagBriefErr 文字摘要>`,只含錯誤類別與代碼(如 `(Error EADDRINUSE)`),不含錯誤訊息、stack、請求內容(D2、D3);`funLog` 之拋錯與 rejection 皆忽略;`reason` 為 `'start'` 或 `'onClientChange'` | 已套 | api-server「onClientChange failures are reported and never break a request」「start failure is reported, not thrown as an unhandled rejection」 | Grep `startServer\(\)` 於 `src/` 須只一處且帶 `.catch`;Grep `fnOnClientChange\(` 於 `src/` 須只一處且在 `try` 內 |
| R13 | 函數之回傳值無法經 JSON 傳輸一律回可辨識之拒絕 `output: { err: 'can not serialize output' }`、`reject: true`(HTTP 200,回覆形狀同其他回覆):函數、Symbol、`toJSON` 回傳 `undefined` 者(`isOmitted`);含 BigInt、循環參照、`toJSON` 拋錯者(回覆之 `JSON.stringify` 拋錯即改覆此值)。`undefined` 不屬此類(維持回覆無 `output` 鍵、使用者端 resolve `undefined`);其餘回傳值不變(含物件內之函數成員仍被省略)。同族四套件一致(參考實作 w-comor-mqtt) | 已套 | api-server「function output that can not be sent」(兩模式)、「error replies through cvErr」內之 `UNSENDABLE`/`SENDABLE` 經使用者端 | Grep `can not serialize output` 於 `src/` 須為 2(`execFunction` 之 `isOmitted` 分支與 `JSON.stringify` 之 catch) |
| R14 | 使用者端 `opt.token` 為安全相關之鍵(識別使用者):以 `rd.strict('token', '*', isEncodable, …)` 先於其餘之鍵讀取;給了而無效(非字串、空字串、含孤立代理碼元、讀取拋錯之存取器)以 `invalid opt.token: must be a non-empty well-formed string`、`opt` 非一般物件以 `invalid opt: must be a readable object` **reject 建構所回傳之 Promise**(不同步拋錯、不取預設、不建立連線、不起計時器、不讀其餘之鍵);`undefined`、`null` 為未給取 `'*'`。作法同 w-comor-websocket | 已套 | api-client「an invalid token…」「token is read before the other keys」「opt that is not a plain object…」;api-server「WComorHapiClient opt.token (real HTTP)」 | Grep `rd\.strict\(` 於 `src/WComorHapiClient.mjs` 須含 `'token'`;`rd\('token'` 須為 0 |

## 站點全集(下游盤查 CH1~CH13)

| 站 | 內容 | 規則 | 處置 |
|---|---|---|---|
| CH1 | Client opt.url/token 預設並寫回 opt | R1 | 已套(`rd`) |
| CH2 | Client funcs 未驗為陣列 | R9 | 已套 |
| CH3 | Client lodash `set(wo, func, f)` 點路徑 | — | 刻意不套(D 類保留:wsemi 無物件路徑寫入) |
| CH4 | Client 固定 1000ms 無限重連 | — | 刻意不套(D 類保留:`pmRetry` 不支援無限重試且須呼叫 `opt.reconn`) |
| CH5 | Server `cloneDeep(opt)` 使外部 hapi 伺服器不可用 | R1、R3 | 已套 |
| CH6 | Server port 任何真值皆收、apiName/routes 散寫 | R1、R2 | 已套 |
| CH7 | Server funcs 讀取 | R6 | 已套 |
| CH8 | Server authenticate 無 catch | R4 | 已套 |
| CH9 | Server `arrHas(funcs, func)` | R6、R7、R13 | 已套 |
| CH10 | Server filterFuncs 改寫共用名單 | R5 | 已套 |
| CH11 | Server `JSON.stringify(data)`、lodash `uniqBy`/`isEqual` | R13(`stringify` 失敗之處置) | 仍刻意不換用 wsemi(D 類保留:`o2j` 失敗回空字串;wsemi 無 `uniqBy`);`JSON.stringify` 之失敗已改覆固定詞彙 |
| CH12 | comor 共用內核(authenticate、per-token 名單、execFunction、bindFuncs) | — | 不做(裁示:先修缺陷,共用核心另議) |
| CH13 | 回應回顯 func、token | R8 | 已套 |

## 破壞性變更紀錄(未升版;升版時併入發布說明)

晚於 1.1.74 者見 `README.md`〈Upgrade notes: error replies, unsendable output and client token (after 1.1.74)〉:拋出值經 wsemi `cvErr`(函數不送原始碼、憑證遮蔽等)、無法傳輸之回傳值回 `can not serialize output` 拒絕、使用者端 `token`／`opt` 給了而無效即拒。

此前者見 `README.md`〈Upgrade notes: opt reading, port, calls and errors〉之表,摘要:port 無效即拒(含 0、空字串、false)、`authenticate`/`filterFuncs` 給了而非函數即拒、`opt` 須為一般物件(或未給)、錯誤訊息改固定詞彙(找不到函數為 `can not find function`)、函數拋錯或 reject 回 `reject: true`、`filterFuncs` 改 per-token 且每次呼叫皆執行、不再寫回呼叫端 opt、`onClientChange` 之 opt 為淺層複本、使用者端 url/token 非字串取預設、伺服器啟動失敗與 `onClientChange` 失敗改為回報(行程不再因啟動失敗之 unhandled rejection 而結束)。

## 已裁示(2026-12-07,主控依原則自決)

- `authenticate`、`filterFuncs` 給了而非函數 ⇒ 拒絕(R11)。
- 找不到函數之訊息 ⇒ `can not find function`(R8)。
- 使用者端 `token` 非字串 ⇒ 原裁示取預設 `'*'`;2026-12-22(排程第 1218 項)改為給了而無效即拒(R14)。
- 函數 resolve `undefined` 時回應之 `output` ⇒ 維持不補(合法呼叫之行為不變);w-comor-mqtt 轉為 `null` 之差異保留。
- `startServer` 之拒絕與 `onClientChange` 之失敗 ⇒ 接住並回報(R12)。
- 伺服器建構子之控制把手 ⇒ 評估後本輪不做,見下。

## 已知限制與觀察(未處置)

- 建構子不回傳控制把手,無法關閉獨立啟動之伺服器,亦無法得知何時已開始服務(測試以 `Hapi.server` 包裝取得實例;啟動失敗已改為回報,見 R12,但呼叫端仍取不到「已失敗」之狀態值)。**評估(2026-12-07)**:加把手並非純增加——(1) 以 `new` 呼叫之建構函數回傳物件會取代實例(`instanceof WComorHapiServer` 改變),改把成員掛在 `this` 則不帶 `new` 之呼叫(嚴格模式下 `this` 為 `undefined`)會拋錯;(2) `close()` 之語意須設計:外部傳入之 `serverHapi` 非本套件所有(hapi 無移除路由之介面)、進行中請求之 `stop` 逾時、啟動未完成時關閉之競態、重複關閉;(3) 提供 `ready` 之 Promise 須另定「失敗不得成為 unhandled rejection」之契約。屬生命週期設計,依主控裁示只列報告、不做;若日後要做,建議另案設計 `close()` 與 `ready`(以 `this` 成員提供並於不帶 `new` 時退回回傳物件)。
- 同一故障於每次請求都回報一次(監聽函數失敗時每個請求兩則),不去重、不限頻;持續故障之伺服器於高流量時日誌量隨請求數成長。要去重者由使用端之 `funLog` 處理。
- 回報只含錯誤類別與代碼(D2 預設安全摘要),`onClientChange` 之錯誤訊息不輸出;使用端需要細節者於自己之監聽函數內 `try/catch`。
- 請求本文非物件(空本文、字串、陣列)時,`data['output'] = …` 拋 TypeError,回應為 500(與舊版相同)。
- 使用者端 `input.mode === 'download file'` 時 axios 以 `responseType: 'blob'` 收回覆,`res.data` 不解析為物件,成功與失敗之呼叫皆 resolve `undefined`(修前即如此;R7、R13 之 reject 於該模式不可見)。
- 請求夾帶之其他欄位仍原樣回顯於回應(舊版即如此;只有 `reject` 因屬傳輸欄位而清除)。

## 測試與改動範圍對照

| 改動範圍 | 須跑之測試 |
|---|---|
| `src/WComorHapiServer.mjs` | `test/api-server.test.mjs`(含與使用者端之整合案)、`test/api-client.test.mjs` |
| `src/WComorHapiClient.mjs` | `test/api-client.test.mjs`、`test/api-server.test.mjs` |
| `test/tools/hapiHelper.mjs` | 上列全部 |

指令(經測試鎖):`node <主控工具>/quiet-run.mjs --lock --name <run 名> -- npm test`;單檔:`npx mocha --no-parallel test/api-server.test.mjs --timeout 180000`。測試只連 127.0.0.1(`port 0` 由系統配發)或以 `Hapi.server` 替身不綁埠,不外連、不占固定埠。
