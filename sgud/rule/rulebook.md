# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

本套件為以HTTP溝通前後端並映射函數之RPC套件(伺服器端`src/WComorHapiServer.mjs`、使用者端`src/WComorHapiClient.mjs`).

測試檔簡稱:server＝`test/api-server.test.mjs`、guard＝`test/api-server-guard.test.mjs`、setup＝`test/api-server-setup.test.mjs`、client＝`test/api-client.test.mjs`、cguard＝`test/api-client-guard.test.mjs`、callback＝`test/api-callback.test.mjs`、transfer＝`test/api-transfer.test.mjs`、reentry＝`test/api-close-reentry.test.mjs`、stream＝`test/api-server-stream.test.mjs`、nofuncs＝`test/api-nofuncs.test.mjs`、util＝`test/unit-util.test.mjs`.

盤點指令之數字不含 JSDoc 與註解列;除另註者外,`src/` 含 `src/util/`.

`src/util/` 內 `packField`、`packReply`、`genClose` 三檔,與 `src/WComorHapiClient.mjs` 內 `bindFuncs`、`callUser`、`notify`、`notifyNoFuncs` 四函數,為同族套件(`w-comor-*`)共用之寫法,各套件逐字相同,修改須四者同改;`packResult` 只用於以缺 `output` 表示 `undefined` 之套件(本套件與 `w-comor-websocket`),該兩者逐字相同.

## 規則總表

| 規則 | 要求 | 狀態 | 測試 | 盤點指令 |
|---|---|---|---|---|
| R1 | opt 一律以 wsemi `getOptReader` 讀取:只讀自有屬性、每鍵一次(有 `onClientChange` 時另淺層複製一次 opt 供其使用,見 R10)、不複製 opt(外部 hapi 伺服器不可深拷貝)、不寫回呼叫端 opt;`known` 為該端全部選項名(Server 14 鍵:`serverHapi`、`port`、`host`、`apiName`、`authenticate`、`checkTimeoutMs`、`filterFuncs`、`onClientChange`、`funcs`、`routes`、`maxMessageBytes`、`debug`、`logDetail`、`funLog`;Client 6 鍵:`url`、`token`、`error`、`reconn`、`debug`、`funLog`),`debug: true` 時未宣告之鍵得一則警告.無效時之處置分兩類:安全相關者拒絕(`port`、`host`、`serverHapi`、`authenticate`、`filterFuncs`、`routes` 之 `gate`;Client 之 `token`、`url`;`opt` 本身),其餘取預設 | 已套 | server「opt is never written…」「accepts an external Hapi server…」;setup「a misspelled key…」「all declared keys given…」;client「an empty frozen opt works…」 | Grep `cloneDeep` 於 `src/` 須為 0;Grep `opt\.[A-Za-z]+ =` 於 `src/` 須為 0;新增選項時同步 `known` |
| R2 | 綁定位址為安全相關:`port` 未給取 8080,給了而無效(非 0~65535 之整數)以 `invalid opt.port: must be an integer from 0 to 65535` 拒絕,`0` 由系統配發;`host` 未給則不把該鍵傳給 hapi(綁定全部介面),給了而非非空字串以 `invalid opt.host: must be a non-empty string` 拒絕;不分是否傳入 `serverHapi` 皆驗 | 已套 | server「port … is rejected」「host … is rejected」「a valid port is used as an integer」「a given host is passed to hapi…」;setup「own server: resolves { port, close }…」 | Grep `strictInt` 於 `src/` 須為 1(`'port'`) |
| R3 | `serverHapi` 保留參照:真值而無 `route`、`ext` 函數以 `invalid opt.serverHapi: must be a hapi server` 拒絕;假值視為未給;傳入時不呼叫 `Hapi.server`,`opt.routes` 不使用亦不檢查(自訂路由由該伺服器自理) | 已套 | server「WComorHapiServer(external server only)」;setup「external server: …」 | Grep `Hapi\.server` 於 `src/` 須為 1 |
| R4 | 檢查函數一律經 `callCheck`(wsemi `pm2resolve` 加 `pmTimeout`,時限 `opt.checkTimeoutMs`)呼叫:同步拋錯、reject、逾時皆轉為結果,以 `r.state !== 'success'` 判失敗,不以錯誤之值判定.`authenticate` 之結果**恰為 `true`** 才通過(直接回傳與 Promise 相同),其餘一律 HTTP 401;拋錯、reject、逾時、結果不是布林者另留診斷一筆,`true` 與 `false` 不留.對外之回覆看不出是哪一種原因 | 已套 | guard「… only true passes…」「rejecting with any kind of value…」「authenticate that does not finish…」「checkTimeoutMs … waits … ms」;server「authenticate: reject, throw, non-Promise (CH8)」 | Grep `callCheck\(` 於 `src/` 須為 3(宣告、`authenticate`、`filterFuncs`);Grep `fnAuthenticate\(` 與 `fnFilterFuncs\(` 須為 0 |
| R5 | 可用函數名單依 token 計算,不共用:每次 `getFuncs` 與**每次呼叫(含不存在之函數)**皆先呼叫 `filterFuncs(token, 全部名稱之複本)`,再判定函數名稱;只保留為真實函數名稱之字串元素,以 lodash 之 `filter` 計算而不呼叫該結果自身之方法(陣列子類別亦可用).拋錯、reject、逾時、結果不是陣列一律為名單失敗:HTTP 200、`{ err: 'can not filter functions' }`、`reject: true`,原因只留在伺服端診斷 | 已套 | server「filterFuncs is per token (CH10)」;setup「filterFuncs failures」「an unknown function also asks filterFuncs…」;transfer「an array given by filterFuncs…」 | Grep `getAllowedFuncs\(` 於 `src/` 須為 2(宣告、`execFunction`);Grep `r\.msg\.filter` 須為 0 |
| R6 | 函數名稱判定先 `isestr(func)` 再以該 token 之名單 `includes`(不以 `arrHas`:wsemi `arrHas` 把陣列輸入當集合);只開放 `opt.funcs`(一般物件)之函數成員,於建立時淺層複本,呼叫時 `fo[func](input)` 使 `this` 為含全部成員之物件.`opt.funcs` 無法讀取(讀取該鍵、取其原型、列舉或讀取成員即拋錯,含已撤銷之 Proxy)以 `invalid opt.funcs: must be a readable object` 拒絕,不含原錯誤文字;讀得到而非一般物件者視為未給 | 已套 | server「func name check (CH9)」「opt.funcs reading (CH7)」「function keeps `this`…」;setup「WComorHapiServer refuses unreadable opt.funcs」;transfer「a revoked proxy, a proxy that throws…」「in contrast: what can be read…」 | Grep `arrHas` 於 `src/` 須為 0;Grep `must be a readable object` 之 `throw` 於 `src/WComorHapiServer.mjs` 須為 1,另 `rd.strict('funcs'` 1 |
| R7 | 伺服器端函數拋錯或 reject:HTTP 200 與 `output: cvErr(err)`(wsemi `cvErr`,四套件一致,不自寫轉換:`{ err, name?, code? }`,`err` 恆為非空字串、憑證遮蔽、函數為 `[Function]`、不含 stack 與 cause、永不拋錯)、`reject: true`.檢查函數之失敗不屬此類(R4、R5),其錯誤不送給使用者端 | 已套 | server「function throws or rejects (CH9)」「error replies through cvErr」;client「call result (function rejection)」 | Grep `cvErr\(` 於 `src/` 須為 1(執行函數之 catch);Grep `packErr` 於 `src/` 須為 0 |
| R8 | 回覆與錯誤訊息為固定詞彙,不含請求之任何內容(token、函數名稱、input、clientId、多餘鍵)(IN K9、V20):驗證不通過 `can not authenticate token`(HTTP **401**,帶 `WWW-Authenticate: Bearer`)、找不到函數或該 token 不可用 `can not find function`(HTTP 200,三種原因同文)、`can not filter functions`、`can not serialize output`、`invalid request: must be a JSON object`(皆 HTTP 200),全部帶 `reject: true` | 已套 | guard「refused and not found calls」「seven kinds of replies…」;server「the not found message does not echo…」 | Grep `\$\{token\}` 於 `src/` 須為 0;Grep `\$\{func\}` 於 `src/` 須為 1(使用者端 `W_COMOR_CLOSED` 之訊息,名稱取自伺服端名單) |
| R9 | 使用者端取得函數名單失敗:建構之 Promise 不落定(R32),每次嘗試經 `notifyNoFuncs`(R31)呼叫 `opt.error` 恰一次,1 秒後重試(先排定重試再通知,使於 `opt.error` 內呼叫 `close()` 時能清除該計時器;拋錯之處置見 R28).值:伺服端之 `output`(如 `{ err: 'can not authenticate token' }`、`{ err: 'can not filter functions' }`)、`'can not connection'`;字串 `'no funcs'` **只用於**回覆不帶 `reject: true` 而形狀不符(`sys` 不為 `'sys'` 或 `funcs` 非陣列;空陣列合格) | 已套 | cguard「getting the function list fails」;client「funcs binding (CH2)」「error and reconnect (unchanged)」;nofuncs | Grep `notify\(fError` 於 `src/` 須為 1;Grep `no funcs` 於 `src/` 須為 1;Grep `haskey` 須為 0 |
| R10 | 傳給 `onClientChange(clients, opt)` 之 `opt` 每次為新物件:呼叫端 opt 之淺層複本並帶入生效之 `apiName`、`routes` 與實際監聽之 `port`(外部伺服器為設定值);複製時 opt 內有拋錯之存取器(getter)者改為只帶生效之三鍵.`clients` 為複本(元素為共用參照);只計已通過驗證且本文為 JSON 物件之請求;`clientId` 非字串記為 `''`;`headers` 不含 `authorization`;`info` 為 hapi 請求資訊之純資料複本(`getInfo`:以其 `toJSON` 取公開欄位並經 JSON 複製;沒有 `toJSON` 者只取自有之原始值),不交出 hapi 之請求物件,因由其標頭可取得 token | 已套 | server「onClientChange gets (clients, opt)…」「an opt key whose getter throws…」;setup「onClientChange」(含「info is a plain copy…」)、「WComorHapiServer onClientChange with a request info that is not from hapi」 | Grep `Object.assign\(\{\}, opt\)` 於 `src/` 須為 1 且在 `try` 內;Grep `delete headers.authorization` 須為 1;Grep `req\.info` 須為 1(`getInfo` 之引數) |
| R11 | `authenticate`、`filterFuncs` 為安全相關鍵(取預設即不驗證、不過濾而 fail-open):給了而非函數(含 `false`、`0`、`''`、物件、陣列、存取器拋錯)以 `invalid opt.authenticate: must be a function`/`invalid opt.filterFuncs: must be a function` **reject**(固定訊息、不帶值);`undefined`、`null` 為未給;`debug: true` 亦拒;先於任何啟動、掛載與提示 | 已套 | server「authenticate … is rejected with a fixed message…」「… whose getter throws…」「… even with opt.debug=true…」「…also when serverHapi is given…」 | Grep `rd\.strict\(` 於 `src/WComorHapiServer.mjs` 須為 4(`'host'`、`'authenticate'`、`'filterFuncs'`,另 `'funcs'` 屬 R6) |
| R12 | 執行期之失敗(檢查函數、`onClientChange`、處理請求時未料之拋錯)不拋出、不成為 unhandled rejection、不影響其他請求,一律經 `report(reason, what, err)` 交 wsemi `getDiag`:`opt.funLog` 為函數則 `(label, { fn, reason, errType, errCode? }, 遮憑證後之錯誤)`,否則 `console.warn` 前兩個引數(`opt.logDetail` 恰為 `true` 時第 2 引數改為遮憑證後之錯誤);不以 `opt.debug` 為條件.**第 1、2 引數不含錯誤訊息文字**.`label` 為 `[<tag>] <what> failed`;`reason` 為 `authenticate`、`filterFuncs`、`onClientChange`、`execFunction`(另啟動提示之 `noAuthenticate`〔R20〕與 `reservedName`〔R29〕,不經 `report`);檢查函數逾時者 `errCode` 為 `TIMEOUT`.不把 `opt` 直接交給 `getDiag`(會讀到繼承鍵).**啟動失敗不屬此類**,以原錯誤 reject(R21) | 已套 | server「onClientChange failures are reported and never break a request」「WComorHapiServer(standalone, a start failure rejects with the original error)」;setup「reports」 | Grep `console\.warn` 與 `getDiagBriefErr` 於 `src/` 須為 0;Grep `report\(` 須為 9(宣告 1、呼叫 8);Grep `fnOnClientChange\(` 須為 1 且在 `try` 內 |
| R13 | 函數之回傳值無法經 JSON 傳輸一律回 `{ err: 'can not serialize output' }`、`reject: true`(HTTP 200):經序列化後消失者(函數、Symbol、`toJSON` 回傳 `undefined`)與無法序列化者(含 BigInt、循環參照、`toJSON` 拋錯).回覆之本文只由 `packResult`(內為 `packReply`、`packField`)組出,三者永不拋錯;**回傳值只序列化一次**(其 `toJSON` 只執行一次),故所判定者即所送出者.`undefined` 不屬此類(回覆無 `output` 鍵、使用者端 resolve `undefined`);其餘回傳值不變(含物件內之函數成員仍被省略) | 已套 | server「function output that can not be sent」(兩模式)、「error replies through cvErr」;guard「request fields nested 5000 levels deep…」;transfer「the output of a function is serialized exactly once…」;util | Grep `can not serialize output` 於 `src/` 須為 1(`src/util/packReply.mjs`);Grep `packResult\(`、`packReply\(` 各須為 2(宣告、使用),`packField\(` 須為 3(宣告、`packReply`、使用者端);Grep `JSON\.stringify` 於 `src/WComorHapiServer.mjs` 須為 1(`getInfo`,R10)、於 `src/WComorHapiClient.mjs` 須為 0 |
| R14 | 使用者端 `opt.token`(識別使用者)與 `opt.url`(連線目標)為安全相關之鍵:同一個 `try` 內以 `rd.strict` 先 `token` 後 `url` 讀取,給了而無效以 `invalid opt.token: must be a non-empty well-formed string`、`invalid opt.url: must be a non-empty string`,`opt` 非一般物件以 `invalid opt: must be a readable object` **reject 建構所回傳之 Promise**(不同步拋錯、不取預設、不建立連線、不起計時器、不讀其餘之鍵);`undefined`、`null` 為未給.網址帶使用者名稱或密碼者(`hasUserInfo`,相對網址亦判)於同一個 `try` 內以 `invalid opt.url: must not contain a username or password` 拒絕,處置相同,因 axios 會據以改送 Basic 認證而刪去 token;無法剖析者不在此判,交 R23.**網址一律先去頭尾空白(`readUrl`),請求用去除後者;去除後沒有內容,或任何一處仍含空白或控制字元(`[\s\p{Cc}]`)者**,於同一處以 `invalid opt.url: can not create a connection` 拒絕,絕對與相對網址皆同(網址之解析會移除定位與換行,所連者即為另一個名稱).診斷設定 `debug`、`funLog` 由 `getOptReader` 先讀(`debug` 為 `true` 時,未宣告之鍵之警告即於此時輸出),不在[不讀其餘之鍵]之列.`isEncodable` 以 wsemi `chkOrmStr(v, { nul: false })` 判定 | 已套 | client「an invalid token…」「token is read before the other keys」「opt that is not a plain object…」;cguard「opt.url」;server「WComorHapiClient opt.token (real HTTP)」 | Grep `rd\.strict\(` 於 `src/WComorHapiClient.mjs` 須為 2;Grep `hasUserInfo\(` 與 `readUrl\(` 各須為 2(宣告、使用) |
| R15 | **驗證早於本體**:權杖只由標頭 `Authorization: Bearer <encodeURIComponent(token)>` 取得(沒有標頭或格式不符為 `''`,無法還原者不呼叫 `authenticate` 即不通過;本體內之 `token` 不讀),於 hapi 之 `onPreAuth` 完成驗證,早於讀取、解壓、解析本體.通過者記於 `WeakMap`(key 為 hapi 之請求物件);api 之處理函數內另以該紀錄作第二道保險,無紀錄即 401 | 已套 | guard「the token comes from the Authorization header」(含「a refused request is answered before its body arrives…」「the api handler reached without a passed check…」);cguard「token and input of any text arrive unchanged…」 | Grep `getToken\(` 於 `src/` 須為 2(宣告、`genGuard`);Grep `data.*'token'` 於 `src/WComorHapiServer.mjs` 須為 0 |
| R16 | **本體之種類、大小與時限**:只收 `application/json`(其他 415;沒有 `Content-Type` 者視為 JSON);大小上限 `opt.maxMessageBytes`(預設 104857600,對解壓後計算;超過 413);api 收完本體之時限為 hapi 之讀取時限 3 分鐘(408)加 1 秒後中斷連線;宣告之大小已超過上限者,收下並丟棄剩餘本體至多 60 秒,使請求端收得到 413.開始執行處理函數、連線結束時皆清除計時器;`gate: 'login'` 之自訂路由只套用丟棄時限(R19) | 已套 | guard「body size and time limits」「a request without a content-type is read as JSON」「WComorHapiServer body settings」「the client leaves while…」 | Grep `setTimeout\(` 於 `src/WComorHapiServer.mjs` 須為 1(`startBodyTimer`) |
| R17 | **回覆之唯一出口與形狀**:回覆一律為 `application/json`,鍵只有 `output`(函數回傳 `undefined` 時不帶)與 `reject`(只在失敗時為 `true`),由 `sendReply` 另組,不以請求物件為底;hapi 自己產生之錯誤(Boom)只在 `cvBoom`(api 路由之 `onPreResponse`)改為同一形狀:以 `sendReply` 另組並複製原標頭(`content-type` 除外),狀態碼不變,**不改寫該錯誤物件**(外部伺服器可能把同一個錯誤用於其他路由),4xx 為固定訊息(400 `bad request`、408 `request timeout`、413 `payload too large`、415 `unsupported media type`),5xx 為 `internal server error` 並留診斷 | 已套 | guard「replies are JSON with output and reject only」「WComorHapiServer on an external server with its own rules」 | Grep `h\.response\(` 於 `src/` 須為 1(`sendReply`);Grep `r\.output\.[a-zA-Z]+ =` 須為 0;Grep `cvBoom` 須為 2(宣告、掛載) |
| R18 | **失敗只有一種通道**(輸入參數之檢測機制 V16、同步與非同步模式之統一):凡函數沒有正常完成者,回覆帶 `reject: true`,使用者端之呼叫一律 reject;不以成功通道之 `{ err }` 表示失敗,使用者端亦不看 `output.err`(遠端函數自己回傳 `{ err }` 者照舊 resolve).使用者端之 reject 值只有四種:字串 `'can not connection'`(連線失敗、HTTP 2xx 而本文不是一般物件,或 HTTP 錯誤而沒有本文)、伺服端之 `output` 物件、HTTP 錯誤而本文不是本套件格式者之該本文(如反向代理之 HTML 字串)、帶 `code` 之 `Error`(`W_COMOR_INVALID_INPUT` 輸入無法序列化或序列化後消失〔函數、Symbol、`toJSON` 回傳 `undefined`〕而未送出、`W_COMOR_CLOSED` 已關閉).送出之 JSON 只由 `packField` 組出,輸入只序列化一次;`undefined` 與未給者以 `null` 送出.是否已關閉於序列化**之後**判定:`input` 之 `toJSON` 或存取器於序列化途中呼叫 `close()` 者,該次呼叫不送出而以 `W_COMOR_CLOSED` reject(先於輸入無法傳輸之判定,其後拋錯或消失者亦同);已關閉之後之呼叫不讀取 `input` | 已套 | guard「seven kinds of replies…」;cguard「sending and errors」「while the input of a call is being serialized…」;client「call result (function rejection)」;transfer「input that disappears when serialized is not sent」 | Grep `client is closed, can not call` 於 `src/` 須為 1 且在 `packField(` 之後.全部組回覆之處:於 `src/WComorHapiServer.mjs` Grep `sendReply\(`(7:宣告 1、呼叫 6)、`sendDeny\(`(3:宣告 1、呼叫 2),扣兩個宣告為 8 處;除執行結果依 `reject` 外皆為失敗.執行結果之來源:Grep `return \{ output` 須為 5(成功 2、帶 `reject: true` 3) |
| R19 | **`opt.routes` 須以 `gate` 寫明誰能使用**(服務端之檢測原則 D2):`'public'` 任何人、`'login'` 與 api 相同之驗證與拒絕回覆;缺少或為其他值者一次列出全部並拒絕啟動,`invalid opt.routes[<i>].gate: must be 'public' or 'login' (<METHOD> <path>, …)`.訊息帶 method 與 path 為 V20[訊息不帶值]之例外:兩者為開發者寫在程式內之常數,不是請求之內容,而 D2 要求指名路由.元素非一般物件、`'login'` 而 `options` 不是一般物件或帶 `ext.onPreAuth` 或以舊鍵 `config` 給設定者亦拒(否則驗證會被取代).掛載前剝除 `gate` 並經 `wrapHandler`(R30),不改呼叫端之物件.**沒有[須某權限]一類**:須某權限者由處理函數自行判斷,待改用共用之把關套件時提供 | 部分(前兩類已套;第三類未提供) | setup「WComorHapiServer opt.routes needs a gate」 | Grep `genGuard\(` 於 `src/` 須為 3(宣告、api、`'login'`) |
| R20 | **未設驗證之提示**(D4):`authenticate` 未給時放行,並於全部選項檢查通過之後、開始監聽或掛入外部伺服器之前,經 `diag` 輸出恰一次(`reason: 'noAuthenticate'`),不受 `opt.debug` 影響;選項無效而 reject 者 0 次;監聽失敗者仍有這一次;`funLog` 拋錯或 reject 不影響啟動 | 已套 | setup「hint when no verification is set」「the hint comes before listening…」「invalid opt gives no hint」 | Grep `hint\(\)` 於 `src/` 須為 3(宣告、外部、自建) |
| R21 | **啟動與關閉契約**:兩端建構子皆回傳 Promise,`opt` 無效一律 reject,不同步拋錯.伺服端:外部伺服器於建構當下同步掛載;開始監聽後 resolve `{ port, close }`(外部伺服器之 `port` 為 `null`);啟動失敗以原錯誤 reject(保留 `code`).`close()` 由 `genClose` 產生:先建立並記下所回傳之 Promise 才執行關閉動作,故重複呼叫與關閉途中之重入(於 `onClientChange` 內、或由使用者端呼叫之 reject 與中止監聽再呼叫)皆回同一個 Promise,關閉動作恰一次:自建者 `server.stop({ timeout: 5000 })`;外部伺服器不停止,本套件之路由其後於驗證之前即回 503 `{ err: 'server is closed' }`,已開始之呼叫照常完成.不取消尚未落定之檢查函數.使用者端:所回傳之 Promise 帶 `close`,先於任何提早返回掛上;關閉後 `opt.error`、`opt.reconn` 0 次、計時器 0 個、進行中之請求中止並以 `W_COMOR_CLOSED` reject,尚未落定之建構 Promise 維持不落定 | 已套 | setup「WComorHapiServer start and close」;cguard「close」;reentry 全檔;util(`genClose`) | Grep `genClose\(` 於 `src/WComorHapiServer.mjs` 與 `src/WComorHapiClient.mjs` 各須為 1 |
| R22 | **名單綁定以路徑判斷、與次序無關、逐名略過**(同族四套件同一份 `bindFuncs(funcs, genFunc)`,只用 `lodash-es` 與傳入之 `genFunc`):同一名單任意排列,操作物件須相同.①名單內不是字串之原始值者(含 `String` 物件)與空字串不取;每個名稱以 `toPath` 剖析成路徑,其後一律看路徑,不看原字串(`a.b` 與 `a["b"]` 為同一處,括號不成對之 `a[` 與 `a` 為同一處);剖析時拋錯者(名稱過長)不取.②以 `sortBy` 依路徑段數、名稱長度、名稱排序:段數使上層名稱(`user`、`["user"]`)先於其下層(`user.group`)而兩者皆可呼叫,後兩鍵使同一處有多種寫法時取用固定者.③**先判整條路徑有無不可用之段(④之 `__proto__` 等),有者整個略過,不建立任何一層**;其餘沿路徑逐段只走自有屬性:沒有者於該處建立自有屬性,中間段為普通物件(下一段為數字者亦同,不建立陣列,故 `a.0`、`a.2`、`a[0]`、`a.length` 可並存),最後一段為函數;中間段因此恆為本函數所建立之物件或已綁定之函數.建立時用 `Object.defineProperty`,同名之繼承屬性為唯讀或存取器者(如嚴格模式函數之 `caller`、`arguments`)仍可建立.只由函數或物件繼承而來之名稱照綁(`user.call`、`toString`).④以下略過而其餘照綁,不拋錯,建構之 Promise 照常 resolve,不算名單失敗,不呼叫 `opt.error`、不重試:路徑已存在者(先到者保留;含函數本身已有之 `user.name`、`user.length`);上一段為函數本身之屬性而無法再往下者(`user.name.x`);任一段為 `__proto__`、`constructor`、`prototype` 者(同 `lodash` 之 `set`,不留下空的上層);路徑只有 `then` 一段者(含 `["then"]`):操作物件由 Promise 交出,有名為 `then` 之函數即成 thenable,建構永不落定且該函數被自動執行(`then.x`、`a.then` 照綁) | 已套 | cguard「the order of the function list does not matter…」(18 案)「binding a function list leaves…」「a name that is too long to be read as a path…」「a name and a name below it both work…」「a function named then…」「elements of the function list that are not non-empty strings…」「a name with a part that can not be used is skipped as a whole…」「a String object in the function list…」「a bracket that is not closed is left out…」 | Grep `lodash-es/set\.js` 於 `src/` 須為 0;Grep `bindFuncs\(` 須為 2(宣告、`core`);Grep `attempt\(toPath` 須為 1;Grep `sortBy\(` 須為 1;Grep `Object\.defineProperty\(o, key` 須為 1 且以 `!has(o, [key])` 為前提 |
| R23 | **網址無效依網址本身判定,不依錯誤之形狀**:於本套件自己包一層之 axios `adapter` 內,底層 adapter 失敗時才判,成功者不論網址皆照常;故不受全域攔截器改寫錯誤影響.判準(`isUsableUrl`)為請求之最終網址無法剖析,或協定不是 http、https:最終網址以 `axios.getUri` 依該次設定之 `baseURL`、`url`、`allowAbsoluteUrls` 組成,瀏覽器內以頁面網址(`document.baseURI`,Web Worker 為 `location.href`)為基底.其餘失敗(連線失敗、`axios.defaults.maxBodyLength` 過小、標頭名稱不合法、代理之環境變數不合法、自備 adapter 之任何錯誤)一律通知並每秒重試.adapter 仍取全域之 `axios.defaults.adapter` 並交入請求設定(全域所給之 `env.fetch` 照用).只有**首次**取得名單時成立才以 `invalid opt.url: can not create a connection` reject 並停止;曾連上或已重試者照一般失敗通知並重試 | 已套 | cguard「… can not be used: rejected once…」「whether a url is invalid follows the url alone…」「an adapter that answers is used…」「the url that is judged is the one axios sends to…」「in a page a relative url…」「only the first attempt judges the url…」「interceptors on the shared axios…」「the fetch given in axios.defaults.env…」 | Grep `badUrl` 於 `src/` 須為 3(初值、判定、使用);Grep `isUsableUrl\(` 須為 2(宣告、判定) |
| R24 | **路由與權限表之對照測試**(D6):以實際啟動之伺服器之路由表(`server.table()`)與測試內之權限表逐條相等比對,並對每條非 `'public'` 之路由以各種無效之 token 實打;新增路由而未填權限表者該案轉紅 | 已套 | setup「the live route table equals the permission table below…」 | 測試檔內之權限表;api 路由之變動須同步 |
| R25 | **外部伺服器以 `routes.ext` 設之全路由擴充對 api 路由照常生效**:路由自帶同名擴充時 hapi 以之取代預設而不合併,故 api 路由所用之兩種由本套件自行併入(單一物件或陣列皆可),次序為[外部之 `onPreAuth` → 本套件之驗證][本套件之 `cvBoom` → 外部之 `onPreResponse`],使外部伺服器於前段擋下者不呼叫 `authenticate` 與函數,於後段所見為已轉換之回覆;其餘種類由 hapi 自行沿用.只適用 api 路由,`'login'` 路由之拒收規則(R19)不變 | 已套 | guard「onPreAuth in the routes.ext of that server…」(2 案)「onPreResponse in the routes.ext of that server…」「the other extensions in the routes.ext…」 | Grep `getHostExt\(` 於 `src/` 須為 3(宣告、`onPreAuth`、`onPreResponse`) |
| R26 | **權杖與本體以本套件所給者送出**:全域攔截器與 `axios.defaults` 皆套用完畢後,於同一個自包之 `adapter` 內、呼叫底層 adapter 之前,寫回 `config.data`、`Content-Type`、`Authorization`,清除 `config.auth`,並刪去描述原本體之 `Content-Length`、`Content-Encoding`(否則伺服端以錯誤之長度或壓縮方式解讀).攔截器所加之其他標頭保留,加入本體之欄位捨棄.全域之 `transformRequest` 不執行.攔截器自行指定 `config.adapter` 者,於本套件之 `transformRequest`(執行於攔截器之後、取用 adapter 之前,`this` 為請求設定)記下並換回自包者,自包者以其為底層 adapter;只用一次,包一層原 adapter 者再轉呼叫時改用全域之 adapter,否則無窮遞迴 | 已套 | cguard「the token and the body that are sent are always the ones of this package」「axios.defaults.transformRequest set by the page…」 | Grep `config\.(data\|auth) =` 於 `src/` 須為 2;Grep `config\.headers\.(set\|delete)\(` 須為 2 |
| R27 | **請求目標不含路徑者(hapi 之 `path` 為空字串,如 `scheme://host`)一律回 400**(`refuseNoPath`,`onRequest` 擴充;自建與外部伺服器皆註冊;`OPTIONS *` 之 `path` 為 `*`,由 hapi 回 400,本文為 hapi 之形狀):回覆為 `{ output: { err: 'bad request' }, reject: true }`,不呼叫 `authenticate`,不交給 hapi 查路由;其餘請求一律放行,不影響外部伺服器之其他路由 | 已套 | guard「WComorHapiServer request target without a path」(2 案) | Grep `refuseNoPath` 於 `src/` 須為 3(宣告、兩處註冊) |
| R28 | **使用者端之回呼拋錯不打斷本套件之步驟,例外照樣浮現**(同族四套件同一份 `callUser(fn, ...args)`):`opt.error`、`opt.reconn` 一律經 `notify(fn, ...args)` 通知,**已呼叫 `close()` 者不通知**(於呼叫回呼之當下判定),其餘交 `callUser`;不是函數者略過;拋錯者於下一輪事件迴圈原樣拋出(同一個值),成為未捕捉之例外(Node.js 預設結束行程),重試、取名單與各呼叫之落定照常.回呼內呼叫 `close()` 者(不論其後是否拋錯)其後不再有任何回呼與請求:`error` 先於通知排定計時器而由 `close()` 清除,`reconn` 之後由 `execFunction` 與 `fail` 再判一次是否已關閉.非同步回呼之 reject 不經此函數,照常為未處理之拒絕,亦不影響重試 | 已套 | callback 全檔(子行程內以 `uncaughtException` 收下);cguard「inside opt.error and inside opt.reconn…」;client「error and reconn that are not functions are skipped」;reentry「closed right after … has arrived…」 | Grep `callUser\(` 於 `src/` 須為 2(宣告、`notify` 內);Grep `notify\(` 須為 3(宣告、`notifyNoFuncs` 內之 `fError`、`fReconn`);Grep `\bf(Error\|Reconn)\(` 須為 0 |
| R29 | **`getFuncs` 為保留名稱**(使用者端以此取得名單):`opt.funcs` 有同名之函數者,該函數不列入名單、不交 `filterFuncs`、`filterFuncs` 加回者亦不採、不執行;於全部選項檢查通過之後、開始監聽或掛入外部伺服器之前,經 `diag` 輸出恰一次(`reason: 'reservedName'`,在 R20 之提示之後),不受 `opt.debug` 影響;其餘函數照常 | 已套 | transfer「getFuncs is a reserved name」(兩模式)、「the hint comes after the one for no verification…」 | Grep `hasReserved` 於 `src/` 須為 2(判定、提示);Grep `reservedName` 須為 1 |
| R30 | **應用端交出之串流開啟或關閉失敗時,服務照常;請求本體之後還有不合語法之內容者,回 400 而服務照常**.①自建伺服器之每條 `opt.routes` 一律經 `wrapHandler(route)` 掛載:其處理函數之結果經 `holdStream` 交還 hapi,處理函數寫於 `handler`、`options`、`config` 或回傳設定之函數內者皆同,引數與 `this` 不變,不改呼叫端之物件,不是函數之處理設定(如 `{ file }`)原樣.②接收本體之請求經 `holdBody`:api 於驗證通過之後(`genGuard(true)` 內,兩模式),自建伺服器之其他路由於 `onPreAuth`;以串流接收本體之路由由其處理函數負責.③自建伺服器之 `clientError` 原有監聽於下一輪事件迴圈才執行;api 之 `cvBoom` 對帶 `connection: close` 之錯誤先讓出一輪才組回覆,並以進入時之錯誤為準(外部伺服器之連線不由本套件處理,故於路由為之),其餘錯誤不讓出.本文為 `null` 之請求不得回 500 | 已套 | stream 全檔;guard「a body that ends after the read limit…」(兩模式,自建者含其他路由);transfer「requests at the edge」 | Grep `wrapHandler\(route\)` 於 `src/` 須為 1;Grep `holdStream\(` 須為 2(宣告、`wrapHandler` 內);Grep `holdBody\(` 須為 4(宣告、其內遞迴、`genGuard`、`onPreAuth`);Grep `setImmediate\(` 須為 2(`cvBoom`、`clientError`) |
| R31 | **沒有可用之 `opt.error` 而取得名單失敗者之提示**.四套件同一段:取得函數名單失敗一律經 `notifyNoFuncs(err)` 一處處理:已關閉者不做任何事;沒有可用之 `opt.error`(未給或給了而無效,即 `fError` 為 `null`)者先提示,再通知 `opt.error`.提示以 `rd.warn('error', 'a function to receive why the function list can not be obtained', 'none')` 輸出:只於 `opt.debug` 恰為 `true` 時輸出,每個行程一次(由 `rd.warn` 去除重複),訊息為固定詞彙,不含對端之文字、網址與 token.`opt.error` 給了而無效者,讀取選項時另有一則無效值之提示.未給 `opt.error` 又未開 `opt.debug` 者看不出原因.名單尚未取得時之連線失敗(連不上、握手或連線被拒)亦為取得名單失敗,同經此處;連線與取名單分開之套件(`w-comor-socketio`、`w-comor-mqtt`、`w-comor-websocket`)以同一份 `notifyError(err)` 依 `gotFuncs`(是否已取得過名單)判定:已取得者之重連失敗只通知 `opt.error`,不提示.只有中斷而沒有錯誤者不屬之,不提示.函數名、變數名、鍵與字樣四套件相同,修改須四者同改.本套件取名單之請求即連線,故連線失敗亦屬之;網址無效而以 Error reject 者(R23)不屬之.`fail` 先排定重試再呼叫 `notifyNoFuncs`(R9),故於 `opt.funLog` 內呼叫 `close()` 亦能清除該計時器 | 已套 | nofuncs「without a usable opt.error…」(`debug` 為真、假、未給、字串 × `opt.error` 有效、未給、`undefined`、無效 × 失敗一次、三次) | Grep `notifyNoFuncs\(` 於 `src/` 須為 2(宣告、`fail` 內);Grep `fError === null` 須為 1 |
| R32 | **連線永久終止時建構 Promise 之落定**.四套件同一段:連線已永久終止(不會再自動重連)而名單尚未取得者,建構之 Promise 以 `code` 為 `W_COMOR_DISCONNECTED` 之 Error reject,訊息為固定詞彙,不含網址與 token;已取得名單者不受影響;已呼叫 `close` 者(含於 `opt.close`、`opt.error` 內呼叫者)維持不落定;`opt.close`、`opt.error` 之通知次數與先後不因此改變.名單被拒而連線仍在或仍會重連者不屬之:維持其通知與其後之重試,Promise 不落定(伺服器端可能稍後才可用,改為 reject 會使原可自行恢復者失敗).**本套件沒有永久終止之情形,故無站點**:取名單失敗(連不上、途中斷、任何 HTTP 錯誤、回覆不是名單)一律每秒重試(CH4);網址無效者以固定訊息 reject(R23).日後增加不再重試之路徑者,須依本列落定 | 已套(無站點) | nofuncs「every failure is retried…」(六種失敗各重試五次而不落定;真實 HTTP 之驗證不通過於其後通過時取得名單) | Grep `reconn\(\)` 於 `src/` 須為 2(宣告、`fail` 內);`fail` 內除已關閉與網址無效者外沒有不重試之分支 |

## 站點全集(下游盤查 CH1~CH13)

| 站 | 內容 | 規則 | 處置 |
|---|---|---|---|
| CH1 | Client opt.url/token 預設並寫回 opt | R1、R14 | 已套(`rd.strict`,給了而無效即拒) |
| CH2 | Client funcs 未驗為陣列 | R9 | 已套 |
| CH3 | Client lodash `set(wo, func, f)` 點路徑 | R22 | 已套(不用 `set`,依路徑逐段建立;wsemi 無物件路徑寫入,故仍用 `lodash-es`) |
| CH4 | Client 固定 1000ms 無限重連 | R9、R21 | 刻意不套(D 類保留:`pmRetry` 不支援無限重試且須呼叫 `opt.reconn`);可由 `close()` 停止 |
| CH5 | Server `cloneDeep(opt)` 使外部 hapi 伺服器不可用 | R1、R3 | 已套 |
| CH6 | Server port 任何真值皆收、apiName/routes 散寫 | R1、R2 | 已套 |
| CH7 | Server funcs 讀取 | R6 | 已套 |
| CH8 | Server authenticate 無 catch | R4 | 已套 |
| CH9 | Server `arrHas(funcs, func)` | R6、R7、R13 | 已套 |
| CH10 | Server filterFuncs 改寫共用名單 | R5 | 已套 |
| CH11 | Server `JSON.stringify(data)`、lodash `uniqBy`/`isEqual` | R13(`stringify` 失敗之處置) | 仍刻意不換用 wsemi(D 類保留:`o2j` 失敗回空字串;wsemi 無 `uniqBy`);`JSON.stringify` 之失敗已改覆固定詞彙 |
| CH12 | comor 共用內核(authenticate、per-token 名單、execFunction、bindFuncs) | — | 不做(裁示:先修缺陷,共用核心另議) |
| CH13 | 回應回顯 func、token 與請求之其他欄位 | R8、R17 | 已套(回覆另組,不以請求為底) |

## 不做(刻意,各附理由)

| 項目 | 理由 |
|---|---|
| 函數執行時限、連線數上限 | 另一題;函數時限會改變合法之長時間呼叫 |
| 函數第 2 引數給呼叫者身分(如 `{ token }`) | 屬新增公開契約,身分來源須先定案,同族四套件另立一項;文件已寫明函數不知道呼叫者是誰 |
| 每個函數自帶權限標記 | 函數須由使用方明確放進 `opt.funcs` 才開放;`filterFuncs` 已可依 token 限制 |
| 未設驗證而綁定非本機位址即拒絕啟動 | 已裁示沿用放行加提示(R20) |
| 改用共用之把關套件(w-serv-gate) | 尚未發布;本套件先以相同之標頭格式、提示文字與選項名實作,日後可直接換用 |
| 使用者端失敗之形式改為與另三套件相同(一律為帶 `W_COMOR_*` 之 `Error`) | 沿用既定之 reject 值;本套件維持四種(R18),README 之錯誤說明列出 |

## 破壞性變更紀錄(升版時併入發布說明)

晚於 1.1.76 者沒有破壞性變更,新增見 `README.md`〈Upgrade notes: a warning when the function list can not be obtained (after 1.1.76)〉(R31).

晚於 1.1.75 者見 `README.md`〈Upgrade notes: authentication before the body, one reply shape and closing (after 1.1.75)〉:伺服端與使用者端須同時升級;被拒之呼叫改為 reject、權杖改放標頭、`authenticate` 須恰為 `true`、回覆之形狀、只收 JSON 與本體上限、`routes` 之 `gate`、建構子回傳 Promise、`funLog` 之引數、移除 `mode`、`opt.url` 之拒絕等.

晚於 1.1.74 者見 `README.md`〈Upgrade notes: error replies, unsendable output and client token (after 1.1.74)〉:拋出值經 wsemi `cvErr`(函數不送原始碼、憑證遮蔽等)、無法傳輸之回傳值回 `can not serialize output` 拒絕、使用者端 `token`／`opt` 給了而無效即拒.

此前者見 `README.md`〈Upgrade notes: opt reading, port, calls and errors〉之表;其中標 (*) 之列於 1.1.75 之後再改.

## 已裁示

2026-12-07(主控依原則自決):

- `authenticate`、`filterFuncs` 給了而非函數 ⇒ 拒絕(R11).
- 找不到函數之訊息 ⇒ `can not find function`(R8).
- 使用者端 `token` 非字串 ⇒ 原裁示取預設 `'*'`;2026-12-22 改為給了而無效即拒(R14).
- 函數 resolve `undefined` 時回應之 `output` ⇒ 維持不補(合法呼叫之行為不變);w-comor-mqtt 轉為 `null` 之差異保留.
- `onClientChange` 之失敗 ⇒ 接住並回報(R12).

2026-12-23(主控;同族四套件之共同規格):

- 驗證不通過、找不到函數改以失敗通道回覆(`reject: true`),前者 HTTP 401、後者 HTTP 200(R8、R18).
- 未給 `host` 維持綁定全部介面,只加說明(R2).
- 未設驗證沿用放行加提示(R20).
- 伺服端建構子回傳 Promise、兩端皆能關閉(R21);2026-12-07 所列[控制把手]之評估就此結案.
- JSON 元素數之上限另立一項,四套件同改(見下).

2026-12-24(主控):

- 外部伺服器之 `routes.ext` 併入 api 路由,先外部後本套件(R25).
- 網址無效改依網址本身判定,兩種 adapter 一致;帶使用者名稱或密碼者於建構時即拒(R14、R23).
- 權杖與本體不受攔截器與 `axios.defaults.auth` 影響(R26).
- 外部伺服器自己之擴充拋錯之回覆形狀、不可擴充之 `Error`:只補文件,不改行為.
- 名稱互為前段者改為兩者皆可呼叫且與名單次序無關(原裁示只補文件),使用端不綁定名稱 `then`;名稱一律以路徑判斷,數字段亦建立普通物件;同族四套件一致(R22).
- 使用者端之回呼拋錯:例外照樣浮現而不打斷套件自己之步驟,同族四套件一致(R28);序列化途中關閉者以 `W_COMOR_CLOSED` 拒絕(R18).

## 已知限制與觀察(未處置)

- **JSON 之元素數沒有獨立上限**(服務端之檢測原則 D3 尚未完全滿足):只由 `opt.maxMessageBytes` 間接限制.待 wsemi 提供計數函數後四套件同改.
- **外部伺服器自己之擴充**:`onRequest`、`onPreResponse`(以 `server.ext` 或 `routes.ext` 登記,不分登記先後)拋錯或中止時,hapi 不再執行其後之擴充或不套用本套件之轉換,回覆為該伺服器所給之形狀,不是 R17 之形狀.
- api 路由之 5xx 由 `cvBoom` 另組為一般回覆後,外部伺服器以 `server.events` 監聽 `request` 事件者不再收到該筆錯誤;原錯誤改由本套件之診斷取得(`reason: 'execFunction'`,R12).若改為交回錯誤物件則 hapi 不再執行其後之 `onPreResponse`,與 R25 不相容.寫於 README〈Breaking changes〉與 JSDoc.
- 外部伺服器以 `server.rules(processor)` 回傳 `ext` 者,hapi 於路由層仍以 api 路由自帶之同名擴充取代之,且其結果只存於 hapi 之私有欄位而無從併入;README 與 JSDoc 寫明改用 `routes.ext` 或 `server.ext`(R25 只涵蓋 `routes.ext`).
- 外部伺服器之 `routes.payload` 設 `output: 'stream'` 或 `parse: false` 者,處理函數收不到已解析之本文,本服務不可用;沒有 content-type 之請求由 hapi 視為 JSON.
- 使用方之 `routes` 處理函數拋出、拒絕或回傳不可擴充之 `Error`(如經 `Object.freeze` 者),hapi 無法把它轉為錯誤回覆,須由使用方避免;`opt.funcs` 之函數與檢查函數不受影響(R4、R7).
- 未知路徑之 404 維持 hapi 之行為(本文為 hapi 之形狀):本套件只處理自己掛上之 api 路由;自訂路由之處理函數所回覆或拋出之錯誤亦照 hapi.
- 使用方之檢查函數自己以 `{ code: 'TIMEOUT' }` 拒絕者,診斷標籤會記成逾時;只影響標籤,對外之回覆相同.
- 使用方之檢查函數以 `{ reason: 'cancelled' }` 形狀之物件拒絕者,回報(R12)之錯誤訊息為空字串;拒收與回覆不受影響.
- R30 之①只涵蓋處理函數之結果;路由自帶之擴充(`onPreHandler`、`onPreResponse` 等)、`pre` 與 `failAction` 直接交回串流者不涵蓋.外部伺服器自己之路由由該伺服器負責.
- 全域攔截器先於請求送出前拋錯者,沒有判定網址之機會(R23),照一般失敗通知並每秒重試,不以網址無效拒絕.
- 檢查函數為同步而長時間不返回者無法中斷,時限對其無效;逾時之非同步函數仍在背景跑完,其結果捨棄.伺服端 `close()` 不取消尚未落定之檢查函數,行程至多再存活 `checkTimeoutMs`.
- `opt.funLog` 回傳自製之 thenable 而 reject 者,`getDiag` 不處理(只處理原生 Promise);不另補.
- 權杖編碼後過長(約 16 KB,Node.js 之標頭總量上限)者無法送出;外部伺服器自訂 CORS 標頭清單者須含 `Authorization`;反向代理以 `Authorization` 作自己之驗證者會衝突.三項皆寫於 README.
- 較大之請求被拒絕而本體尚在傳送時,請求端可能只看到連線中斷,使用者端得 `'can not connection'`(寫於 README).
- 同一故障於每次請求都回報一次(監聽函數失敗時每個請求兩則),不去重、不限頻;持續故障之伺服器於高流量時日誌量隨請求數成長.要去重者由使用端之 `funLog` 處理.
- 傳給 `onClientChange` 之 `clients` 為淺層複本,元素仍為內部所用之同一批物件;監聽函數改動元素之內容會被下一次比較看到.
- 攔截器或 `axios.defaults.baseURL` 所給之網址帶使用者名稱或密碼者,axios 仍會改送 Basic 認證而刪去 token(R14 只檢 `opt.url`,R26 只清 `config.auth`);寫於 README.
- 網址無效只看網址(R23):自備 adapter 而用 http、https 以外之協定者,以及 Node.js 內以 `axios.defaults.socketPath` 搭配相對網址者,adapter 成功時照常使用,首次連線失敗即視為網址無效而不重試;後者改給完整之 `http://localhost/…` 即可.

## 測試與改動範圍對照

| 改動範圍 | 須跑之測試 |
|---|---|
| `src/WComorHapiServer.mjs` | `test/api-server.test.mjs`、`test/api-server-guard.test.mjs`、`test/api-server-setup.test.mjs`、`test/api-server-stream.test.mjs`、`test/api-transfer.test.mjs`、`test/api-close-reentry.test.mjs`、`test/api-client-guard.test.mjs`(末者含真實 HTTP 往返) |
| `src/WComorHapiClient.mjs` | `test/api-client.test.mjs`、`test/api-client-guard.test.mjs`、`test/api-nofuncs.test.mjs`、`test/api-callback.test.mjs`、`test/api-transfer.test.mjs`、`test/api-close-reentry.test.mjs`、`test/api-server.test.mjs`(與使用者端之整合案) |
| `src/util/` | `test/unit-util.test.mjs` 與上列全部 |
| `test/tools/hapiHelper.mjs`、`test/tools/netGuard.mjs` | 上列全部 |
| `test/tools/bindHelper.mjs` | `test/api-client-guard.test.mjs` |
| `test/tools/callbackHelper.mjs` | `test/api-callback.test.mjs` |
| `test/tools/forkHelper.mjs` | `test/api-client-guard.test.mjs`、`test/api-callback.test.mjs` |

指令(經測試鎖):`node <主控工具>/quiet-run.mjs --lock --name <run 名> -- npm test`;單檔:`npx mocha --no-parallel test/api-server.test.mjs --timeout 180000`.測試只連 127.0.0.1(`port 0` 由系統配發)或以 `Hapi.server` 替身不綁埠,不外連、不占固定埠;`test/tools/netGuard.mjs` 於執行期擋下非迴路位址與使用者端預設網址之連線,被擋而未預期者使該案轉紅.
