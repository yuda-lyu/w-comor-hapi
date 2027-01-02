# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

本套件為以HTTP溝通前後端並映射函數之RPC套件(伺服器端`src/WComorHapiServer.mjs`、使用者端`src/WComorHapiClient.mjs`).

測試檔簡稱:server＝`test/api-server.test.mjs`、guard＝`test/api-server-guard.test.mjs`、setup＝`test/api-server-setup.test.mjs`、client＝`test/api-client.test.mjs`、cguard＝`test/api-client-guard.test.mjs`、callback＝`test/api-callback.test.mjs`、transfer＝`test/api-transfer.test.mjs`、reentry＝`test/api-close-reentry.test.mjs`、stream＝`test/api-server-stream.test.mjs`、nofuncs＝`test/api-nofuncs.test.mjs`、nodes＝`test/api-nodes.test.mjs`、user＝`test/api-user.test.mjs`、core＝`test/api-core.test.mjs`、funcs＝`test/api-funcs.test.mjs`、json＝`test/api-json.test.mjs`、clients＝`test/api-clients.test.mjs`、cfail＝`test/api-client-fail.test.mjs`、deps＝`test/unit-deps.test.mjs`.

盤點指令之數字不含 JSDoc 與註解列.

同族套件(`w-comor-*`)共用者取自 `w-comor-core`(R39):選項之讀取、請求之解析與執行、回覆之組成、診斷、`genClose`、`packField`、`bindFuncs`、`callUser` 與使用者端之通知,要改者改該套件,不於本套件另寫.網址之字元檢查(R14)由各套件自行實作而規則相同;測試檔 funcs、json、deps 與 `test/tools/leak.mjs` 之案四套件相同.

## 分冊索引

2026-12-30 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、規則總表中兩端共用者(opt 之讀取、無法傳輸、失敗之通道、啟動與關閉契約、共用核心之接線)、站點全集、不做、破壞性變更紀錄、已裁示、已知限制與觀察、測試與改動範圍對照 | 〈規則總表〉、R1、R13、R18、R21、R34、R39、〈站點全集〉、〈不做〉、〈破壞性變更紀錄〉、〈已裁示〉、〈已知限制與觀察〉、〈測試與改動範圍對照〉 |
| `rulebook_server.md` | 伺服器端:綁定位址、`serverHapi`、檢查函數與時限、函數名單依 token、函數拋錯、固定詞彙、`onClientChange`、安全相關鍵、執行期失敗、驗證早於本體、本體之種類與大小及時限、回覆之唯一出口、`opt.routes` 之 `gate`、未設驗證之提示、路由與權限表、外部伺服器之全路由擴充、無路徑之請求回 400、`getFuncs` 為保留名稱、串流失敗、函數於建立時取一次、使用者端名單之登記、單則訊息之元素數上限、函數得知呼叫者 | R2～R8、R10～R12、R15～R17、R19、R20、R24、R25、R27、R29、R30、R33、R35、R37、R38 |
| `rulebook_client.md` | 使用者端:取得名單失敗、`opt.token` 與 `opt.url` 之檢查、名單綁定、網址無效之判定、權杖與本體以本套件所給者送出、回呼拋錯、沒有可用之 `opt.error` 之提示、建構之 Promise 之落定、失敗值之內容 | R9、R14、R22、R23、R26、R28、R31、R32、R36 |

## 規則總表

本節之 R2～R12、R14～R17、R19、R20、R22～R33、R35～R38 已分冊,所在之檔見〈分冊索引〉.

| 規則 | 要求 | 狀態 | 測試 | 盤點指令 |
|---|---|---|---|---|
| R1 | opt 一律以 wsemi `getOptReader` 讀取:只讀自有屬性、每鍵一次(有 `onClientChange` 時另淺層複製一次 opt 供其使用,見 R10)、不複製 opt(外部 hapi 伺服器不可深拷貝)、不寫回呼叫端 opt;`known` 為該端全部選項名(Server 16 鍵:`serverHapi`、`port`、`host`、`apiName`、`routes` 由本套件讀取,`authenticate`、`filterFuncs`、`getUserIdByToken`、`checkTimeoutMs`、`onClientChange`、`funcs`、`maxMessageBytes`、`maxNodes`、`logDetail`、`funLog` 由 `w-comor-core` 之 `readServerOpt` 讀取〔名稱取自 `SERVER_OPT_KEYS`〕,另 `debug`;Client 6 鍵:`url`、`token`、`error`、`reconn`、`debug`、`funLog`),`debug: true` 時未宣告之鍵得一則警告.無效時之處置分兩類:安全相關者拒絕(`port`、`host`、`serverHapi`〔讀取即拋錯者亦同〕、`authenticate`、`filterFuncs`、`getUserIdByToken`、`routes` 之 `gate`;Client 之 `token`、`url`;`opt` 本身),其餘取預設 | 已套 | server「opt is never written…」「accepts an external Hapi server…」;setup「a misspelled key…」「all declared keys given…」;client「an empty frozen opt works…」 | Grep `cloneDeep` 於 `src/` 須為 0;Grep `opt\.[A-Za-z]+ =` 於 `src/` 須為 0;Grep `readServerOpt\(` 須為 1;新增選項時同步 `known` |
| R13 | 函數之回傳值無法經 JSON 傳輸一律回 `{ err: 'can not serialize output' }`、`reject: true`(HTTP 200):經序列化後消失者(函數、Symbol、`toJSON` 回傳 `undefined`)與無法序列化者(含 BigInt、循環參照、`toJSON` 拋錯).回覆之本文只由 `packReply(undefined, reply)`(取自 `w-comor-core`)組出,永不拋錯;**回傳值只序列化一次**(其 `toJSON` 只執行一次),故所判定者即所送出者.`undefined` 不屬此類(回覆無 `output` 鍵、使用者端 resolve `undefined`);其餘回傳值不變(含物件內之函數成員仍被省略) | 已套 | server「function output that can not be sent」(兩模式)、「error replies through cvErr」;guard「request fields nested 5000 levels deep…」;transfer「the output of a function is serialized exactly once…」;json(README 傳輸表之各列,四套件同案) | Grep `packReply\(` 於 `src/` 須為 1(`sendReply` 內),`packField\(` 須為 1(使用者端);Grep `JSON\.stringify` 於 `src/WComorHapiServer.mjs` 須為 1(`getInfo`,R10)、於 `src/WComorHapiClient.mjs` 須為 0 |
| R18 | **失敗只有一種通道**(輸入參數之檢測機制 V16、同步與非同步模式之統一):凡函數沒有正常完成者,回覆帶 `reject: true`,使用者端之呼叫一律 reject;不以成功通道之 `{ err }` 表示失敗,使用者端亦不看 `output.err`(遠端函數自己回傳 `{ err }` 者照舊 resolve);既無 `output` 亦無 `reject` 者為成功而值為 `undefined`.使用者端之 reject 值一律為帶 `code` 之 `Error`,代碼與另三套件相同,只有四種:`W_COMOR_REMOTE_ERROR`(收到回覆而失敗:訊息為 `output.err` 之文字,沒有者為固定之 `unknown error`;對端給了 `output.name`、`output.code` 者另有 `remoteName`、`remoteCode`;本文不是本套件格式者如反向代理之 HTML 不交出該本文)、`W_COMOR_DISCONNECTED`(沒有收到回覆或未收完,`connection is closed before getting the reply`)、`W_COMOR_INVALID_INPUT`(輸入無法序列化或序列化後消失〔函數、Symbol、`toJSON` 回傳 `undefined`〕而未送出)、`W_COMOR_CLOSED`(已關閉).送出之 JSON 只由 `packField` 組出,輸入只序列化一次;`undefined` 與未給者以 `null` 送出.是否已關閉於序列化**之後**判定:`input` 之 `toJSON` 或存取器於序列化途中呼叫 `close()` 者,該次呼叫不送出而以 `W_COMOR_CLOSED` reject(先於輸入無法傳輸之判定,其後拋錯或消失者亦同);已關閉之後之呼叫不讀取 `input` | 已套 | guard「seven kinds of replies…」;cguard「sending and errors」「while the input of a call is being serialized…」;client「call result (function rejection)」;transfer「input that disappears when serialized is not sent」 | Grep `client is closed, can not call` 於 `src/` 須為 1 且在 `packField(` 之後.全部組回覆之處:於 `src/WComorHapiServer.mjs` Grep `sendReply\(` 須為 3(宣告、`sendFail` 內、執行結果),`sendFail\(` 須為 7(宣告、`sendDeny` 內、已關閉、`cvBoom`、元素數超過上限、不是 JSON 物件、不含路徑),`sendDeny\(` 須為 3(宣告、驗證、第二道保險);除執行結果依 `reject` 外皆為失敗.使用者端:Grep `reject\(gen` 於 `src/WComorHapiClient.mjs` 須為 6,其餘 `reject\(` 只有建構之 Promise 之二處 |
| R21 | **啟動與關閉契約**:兩端建構子皆回傳 Promise,`opt` 無效一律 reject,不同步拋錯.伺服端:外部伺服器於建構當下同步掛載;開始監聽後 resolve `{ port, close }`(外部伺服器之 `port` 為 `null`);啟動失敗以原錯誤 reject(保留 `code`).`close()` 由 `genClose`(取自 `w-comor-core`)產生:先建立並記下所回傳之 Promise 才執行關閉動作,故重複呼叫與關閉途中之重入(於 `onClientChange` 內、或由使用者端呼叫之 reject 與中止監聽再呼叫)皆回同一個 Promise,關閉動作恰一次:自建者 `server.stop({ timeout: 5000 })`;外部伺服器不停止,本套件之路由其後於驗證之前即回 503 `{ err: 'server is closed' }`,已開始之呼叫照常完成;hapi 沒有移除路由之方法,該路由仍在,故同一伺服器要再掛入本套件者須換 `apiName`(同名者以 hapi 之路由衝突拒絕).不取消尚未落定之檢查函數.使用者端:所回傳之 Promise 帶 `close`,先於任何提早返回掛上;關閉後 `opt.error`、`opt.reconn` 0 次、計時器 0 個、進行中之請求中止並以 `W_COMOR_CLOSED` reject,尚未落定之建構 Promise 維持不落定 | 已套 | setup「WComorHapiServer start and close」;cguard「close」;reentry 全檔 | Grep `genClose\(` 於 `src/WComorHapiServer.mjs` 與 `src/WComorHapiClient.mjs` 各須為 1 |
| R34 | **相依宣告與實際載入一致**(四套件同一規則):`src/` 載入之外部套件皆列於 `package.json` 之 `dependencies`,或由所列之自有套件帶入;`dependencies` 所列者皆由 `src/` 載入,不載入而仍須列出者於測試之 `ALLOW` 附理由.現有例外只有 `@hapi/inert`(使用端於自己之 hapi 伺服器提供靜態檔案時註冊所用) | 已套 | deps | 測試以 AST 取得全部載入(`import`、`export from`、`import()`、`require()`),不以文字搜尋 |
| R39 | **共用核心之接線**:`w-comor-core` 已提供者一律取用,不於本套件另寫:伺服器端 `SERVER_OPT_KEYS`、`MSG_TOO_MANY`、`readServerOpt`、`createServerKit`(取其 `notices`、`verify`、`report`、`parseRequest`、`execute`、`packReply`)、`genClose`;使用者端 `isEncodable`、`bindFuncs`、`genRemoteErr`、`genClose`、`packField`、`createClientNotifier`(取其 `notify`、`notifyNoFuncs`).驗證於讀取本體之前執行(R15)而 `execute` 亦會驗證,故 `createServerKit` 建立兩份:給 `authenticate` 者用於驗證、提示與診斷,`authenticate` 為 `null` 者用於解析、執行與組回覆,使每次請求之 `opt.authenticate` 恰呼叫一次.`onClientChange` 之第 2 引數須帶生效之鍵(R10),故不用其 `changeClients`.共用函數本身之行為由該套件之測試驗證;本套件之測試驗其每一取用處確有接上 | 已套 | core 全檔(兩模式),以及各規則所列之測試 | Grep `w-comor-core` 於 `src/` 須為 2(兩端之匯入);Grep `createServerKit\(` 須為 2;Grep `verify\(` 須為 1 |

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
| CH12 | comor 共用內核(authenticate、per-token 名單、execFunction、bindFuncs) | R39 | 已套(`w-comor-core`) |
| CH13 | 回應回顯 func、token 與請求之其他欄位 | R8、R17 | 已套(回覆另組,不以請求為底) |

## 不做(刻意,各附理由)

| 項目 | 理由 |
|---|---|
| 函數執行時限、連線數上限 | 另一題;函數時限會改變合法之長時間呼叫 |
| 函數第 2 引數給 token | 函數只得 `opt.getUserIdByToken` 所回傳之 `userId`(R38),token 不交給函數 |
| 每個函數自帶權限標記 | 函數須由使用方明確放進 `opt.funcs` 才開放;`filterFuncs` 已可依 token 限制 |
| 未設驗證而綁定非本機位址即拒絕啟動 | 已裁示沿用放行加提示(R20) |
| 改用共用之把關套件(w-serv-gate) | 尚未發布;本套件先以相同之標頭格式、提示文字與選項名實作,日後可直接換用 |
| 使用者端之錯誤附帶 HTTP 狀態碼 | 與另三套件一致,以 `code` 分辨;要依狀態碼處理者另立一項 |

## 破壞性變更紀錄(升版時併入發布說明)

晚於 1.1.80 者見 `README.md`〈Upgrade notes: errors with a code, who is calling, and the number of elements (after 1.1.80)〉:使用者端之失敗值一律為帶 `code` 之 `Error`(R18);不是 JSON 物件之本體改回 HTTP 400 與固定訊息(R8);外部伺服器之擴充所見之 `req.payload` 為 Buffer(R16);`serverHapi` 讀取即拋錯者拒絕(R3);函數之 `this` 為所給之 `opt.funcs` 本身(R33).

晚於 1.1.79 者見 `README.md`〈Upgrade notes: the clients that are counted, names and addresses (after 1.1.79)〉:`clients` 之計數與移除時機(R35)、名稱 `toJSON` 不綁定(R22)、`opt.url` 不收格式字元(R14)、函數於建立時取一次(R33).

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
- JSON 元素數之上限另立一項,四套件同改(已套,R37).

2026-12-24(主控):

- 外部伺服器之 `routes.ext` 併入 api 路由,先外部後本套件(R25).
- 網址無效改依網址本身判定,兩種 adapter 一致;帶使用者名稱或密碼者於建構時即拒(R14、R23).
- 權杖與本體不受攔截器與 `axios.defaults.auth` 影響(R26).
- 外部伺服器自己之擴充拋錯之回覆形狀、不可擴充之 `Error`:只補文件,不改行為.
- 名稱互為前段者改為兩者皆可呼叫且與名單次序無關(原裁示只補文件),使用端不綁定名稱 `then`;名稱一律以路徑判斷,數字段亦建立普通物件;同族四套件一致(R22).
- 使用者端之回呼拋錯:例外照樣浮現而不打斷套件自己之步驟,同族四套件一致(R28);序列化途中關閉者以 `W_COMOR_CLOSED` 拒絕(R18).

## 已知限制與觀察(未處置)

- 訊息之深度沒有獨立上限,只由 `opt.maxNodes`(R37)與 `opt.maxMessageBytes` 間接限制.
- `opt.filterFuncs` 限制的是能呼叫哪些函數,`opt.getUserIdByToken` 只告知函數呼叫者是誰(R38),能動哪些資料仍由各函數自行判定.
- 本體宣告之壓縮方式不是 `gzip`、`deflate`、`identity` 者(如 `br`),hapi 不解壓而原樣交出,故以[不是 JSON 物件]回 400.
- **外部伺服器自己之擴充**:`onRequest`、`onPreResponse`(以 `server.ext` 或 `routes.ext` 登記,不分登記先後)拋錯或中止時,hapi 不再執行其後之擴充或不套用本套件之轉換,回覆為該伺服器所給之形狀,不是 R17 之形狀.
- api 路由之 5xx 由 `cvBoom` 另組為一般回覆後,外部伺服器以 `server.events` 監聽 `request` 事件者不再收到該筆錯誤;原錯誤改由本套件之診斷取得(`reason: 'execFunction'`,R12).若改為交回錯誤物件則 hapi 不再執行其後之 `onPreResponse`,與 R25 不相容.寫於 README〈Breaking changes〉與 JSDoc.
- 外部伺服器以 `server.rules(processor)` 回傳 `ext` 者,hapi 於路由層仍以 api 路由自帶之同名擴充取代之,且其結果只存於 hapi 之私有欄位而無從併入;README 與 JSDoc 寫明改用 `routes.ext` 或 `server.ext`(R25 只涵蓋 `routes.ext`).
- 外部伺服器之 `routes.payload` 設 `output` 為 `'stream'` 或 `'file'` 者,處理函數收不到本文,一律以[不是 JSON 物件]回 400,本服務不可用;沒有 content-type 之請求由 hapi 視為 JSON.
- 使用方之 `routes` 處理函數拋出、拒絕或回傳不可擴充之 `Error`(如經 `Object.freeze` 者),hapi 無法把它轉為錯誤回覆,須由使用方避免;`opt.funcs` 之函數與檢查函數不受影響(R4、R7).
- 未知路徑之 404 維持 hapi 之行為(本文為 hapi 之形狀):本套件只處理自己掛上之 api 路由;自訂路由之處理函數所回覆或拋出之錯誤亦照 hapi.

- 使用方之檢查函數以 `{ reason: 'cancelled' }` 形狀之物件拒絕者,回報(R12)之錯誤訊息為空字串;拒收與回覆不受影響.
- R30 之①只涵蓋處理函數之結果;路由自帶之擴充(`onPreHandler`、`onPreResponse` 等)、`pre` 與 `failAction` 直接交回串流者不涵蓋.外部伺服器自己之路由由該伺服器負責.
- 全域攔截器先於請求送出前拋錯者,沒有判定網址之機會(R23),照一般失敗通知並每秒重試,不以網址無效拒絕.
- 檢查函數為同步而長時間不返回者無法中斷,時限對其無效;逾時之非同步函數仍在背景跑完,其結果捨棄.伺服端 `close()` 不取消尚未落定之檢查函數,行程至多再存活 `checkTimeoutMs`.
- `opt.funLog` 回傳自製之 thenable 而 reject 者,`getDiag` 不處理(只處理原生 Promise);不另補.
- 權杖編碼後過長(約 16 KB,Node.js 之標頭總量上限)者無法送出;外部伺服器自訂 CORS 標頭清單者須含 `Authorization`;反向代理以 `Authorization` 作自己之驗證者會衝突.三項皆寫於 README.
- 較大之請求被拒絕而本體尚在傳送時,請求端可能只看到連線中斷,使用者端得 `W_COMOR_DISCONNECTED`(寫於 README).
- 同一故障於每次請求都回報一次(監聽函數失敗時每個請求兩則),不去重、不限頻;持續故障之伺服器於高流量時日誌量隨請求數成長.要去重者由使用端之 `funLog` 處理.
- 傳給 `onClientChange` 之 `clients` 為淺層複本,元素仍為內部所用之同一批物件;監聽函數改動元素之內容會被下一次比較看到.
- 攔截器或 `axios.defaults.baseURL` 所給之網址帶使用者名稱或密碼者,axios 仍會改送 Basic 認證而刪去 token(R14 只檢 `opt.url`,R26 只清 `config.auth`);寫於 README.
- 網址無效只看網址(R23):自備 adapter 而用 http、https 以外之協定者,以及 Node.js 內以 `axios.defaults.socketPath` 搭配相對網址者,adapter 成功時照常使用,首次連線失敗即視為網址無效而不重試;後者改給完整之 `http://localhost/…` 即可.
- 函數名稱之各段若為 `then`、`toJSON` 而不在最上層(如 `a.then`、`a.toJSON`)則照綁(R22):使用端不可把 `wo.a` 直接交給 `await`、由 Promise 回傳或交給 `JSON.stringify`.
- 輸入之任何一層有名為 `__proto__` 之鍵者,照收為自有鍵(四套件一致),不影響 `Object.prototype`;函數內以之合併物件者由使用方自行避免.

## 測試與改動範圍對照

| 改動範圍 | 須跑之測試 |
|---|---|
| `src/WComorHapiServer.mjs` | `test/api-server.test.mjs`、`test/api-server-guard.test.mjs`、`test/api-server-setup.test.mjs`、`test/api-server-stream.test.mjs`、`test/api-transfer.test.mjs`、`test/api-close-reentry.test.mjs`、`test/api-client-guard.test.mjs`(末者含真實 HTTP 往返)、`test/api-funcs.test.mjs`、`test/api-json.test.mjs`、`test/api-clients.test.mjs`、`test/api-nodes.test.mjs`、`test/api-user.test.mjs`、`test/api-core.test.mjs` |
| `src/WComorHapiClient.mjs` | `test/api-client.test.mjs`、`test/api-client-guard.test.mjs`、`test/api-nofuncs.test.mjs`、`test/api-callback.test.mjs`、`test/api-transfer.test.mjs`、`test/api-close-reentry.test.mjs`、`test/api-client-fail.test.mjs`、`test/api-json.test.mjs`、`test/api-server.test.mjs`(與使用者端之整合案) |
| `w-comor-core` 之升版 | 上列全部 |
| `package.json` 之 `dependencies` 與 `src/` 之匯入 | `test/unit-deps.test.mjs` |
| `test/tools/leak.mjs` | `test/api-client-fail.test.mjs` |
| `test/tools/hapiHelper.mjs`、`test/tools/netGuard.mjs` | 上列全部 |
| `test/tools/bindHelper.mjs` | `test/api-client-guard.test.mjs` |
| `test/tools/callbackHelper.mjs` | `test/api-callback.test.mjs` |
| `test/tools/forkHelper.mjs` | `test/api-client-guard.test.mjs`、`test/api-callback.test.mjs` |

指令(經測試鎖):`node <主控工具>/quiet-run.mjs --lock --name <run 名> -- npm test`;單檔:`npx mocha --no-parallel test/api-server.test.mjs --timeout 180000`.測試只連 127.0.0.1(`port 0` 由系統配發)或以 `Hapi.server` 替身不綁埠,不外連、不占固定埠;`test/tools/netGuard.mjs` 於執行期擋下非迴路位址與使用者端預設網址之連線,被擋而未預期者使該案轉紅.
