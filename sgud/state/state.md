# 狀態(現況)

本檔記載已開發功能之最新狀態(只記現況,不寫過程;過程寫入`sgud/exp/experience.md`).規則帳本為藍圖(`sgud/rule/rulebook.md`),兩者比對即知尚未做到者.

更新日:2027-01-02.套件版本 1.1.80,須 wsemi ≥ 1.9.138、`w-comor-core` ≥ 1.0.1;下列標[晚於 1.1.80]者為其後之改動,見 README〈Upgrade notes: errors with a code, who is calling, and the number of elements (after 1.1.80)〉.1.1.75 以前之伺服端與使用者端須同時升級.

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| 四套件共用者取自 `w-comor-core`,不另寫 | 完成(晚於 1.1.80);每次請求之 `opt.authenticate` 恰呼叫一次 | R39 | `api-core` |
| 單則訊息之元素數上限 `opt.maxNodes` | 完成(晚於 1.1.80);預設 5000000,超過者不解析、不執行,只有該次呼叫失敗 | R37 | `api-nodes` |
| 函數得知呼叫者:`opt.getUserIdByToken`,第 2 引數 `{ userId }` | 完成(晚於 1.1.80);未給者只收到 `input` | R38 | `api-user` |
| 伺服器端獨立啟動 | 完成;建構子回傳 Promise,開始監聽後 resolve `{ port, close }`,啟動失敗以原錯誤 reject;`port`(0~65535)與 `host` 給了而無效即拒 | R2、R21 | `api-server`、`api-server-setup` |
| 伺服器端掛入外部 hapi 伺服器(`opt.serverHapi`) | 完成;建構當下掛載,resolve `{ port: null, close }`;`close()` 不停止該伺服器,本套件之路由其後回 503(路由仍在,同一伺服器再掛入須換 `apiName`),重複呼叫與重入皆得同一個 Promise;該伺服器以 `routes.ext` 設之擴充對 api 路由照常生效 | R1、R3、R21、R25 | `api-server`、`api-server-setup`、`api-server-guard`、`api-close-reentry` |
| 請求目標不含路徑者回 400(自建與外部伺服器) | 完成 | R27 | `api-server-guard` |
| 驗證(`opt.authenticate`) | 完成;權杖由標頭 `Authorization` 取得,於讀取本體前驗證,恰為 `true` 才通過,不通過為 HTTP 401;非同步者以 `opt.checkTimeoutMs` 限時;未給者放行並提示一次 | R4、R11、R15、R20 | `api-server-guard`、`api-server`、`api-server-setup` |
| 依 token 過濾可用函數(`opt.filterFuncs`) | 完成;每次 `getFuncs` 與每次呼叫(含不存在之函數)皆先執行;失敗為 `can not filter functions` | R5、R11 | `api-server`、`api-server-setup`、`api-funcs` |
| 函數名單與函數本體(`opt.funcs`) | 完成;建立時取一次,其後增刪改不影響已建立之服務;`this` 為所給之 `opt.funcs`(晚於 1.1.80) | R33 | `api-funcs` |
| 請求本體之限制 | 完成;只收 JSON、上限 `opt.maxMessageBytes`(預設 100 MB)、收完本體有時限;`opt.routes` 之各路由由其 `options.payload` 設定(未設者 1 MB).D3(驗證早於本體、大小與元素數皆有上限)已滿足;不是 JSON 物件者回 400(晚於 1.1.80) | R16、R37 | `api-server-guard` |
| 函數呼叫與回覆 | 完成;回覆一律為 JSON,鍵只有 `output` 與 `reject`,不含請求內容;函數之回傳值只序列化一次,無法傳輸與序列化後消失者為 `can not serialize output`,各種值經傳輸後成為何值見 README 之表;凡函數沒有正常完成者皆帶 `reject: true`;HTTP 錯誤之本文為同一形狀,另組回覆而不改寫錯誤物件 | R6、R7、R8、R13、R17、R18 | `api-server-guard`、`api-server`、`api-transfer`、`api-json` |
| `getFuncs` 為保留名稱 | 完成;`opt.funcs` 有同名者不列入名單、不執行,啟動時提示一次 | R29 | `api-transfer` |
| 應用端交出之串流開啟或關閉失敗時服務照常;請求本體之後還有不合語法之內容者回 400 而服務照常 | 完成;前者只包自建伺服器之 `opt.routes`,後者自建伺服器之全部路由,外部伺服器只及於本套件之 api 路由 | R30 | `api-server-stream` |
| 自訂路由(`opt.routes`) | 部分;須寫 `gate`:`'public'` 與 `'login'` 已提供,[須某權限]未提供(由處理函數自行判斷) | R19、R24 | `api-server-setup` |
| `onClientChange(clients, opt)` | 完成;只計已通過驗證之請求,`clients` 與 `opt` 為複本,`headers` 不含權杖,`info` 為純資料複本;沒有 `clientId` 之請求各計一筆,連線中斷者即移除並通知(晚於 1.1.79) | R10、R12、R35 | `api-server`、`api-server-setup`、`api-clients` |
| 診斷(`opt.funLog`、`opt.logDetail`) | 完成;第 1、2 引數不含錯誤訊息文字,第 3 引數為遮憑證後之錯誤 | R12、R20 | `api-server-setup`、`api-server-guard` |
| 使用者端(`WComorHapiClient`) | 完成;`token`、`url` 給了而無效即拒,`url` 帶使用者名稱或密碼者、去頭尾空白後仍含空白、控制字元或格式字元(晚於 1.1.79)者亦拒;網址無效依網址本身判定;權杖與本體不受全域攔截器與 `axios.defaults.auth` 影響;呼叫失敗一律以帶 `code` 之 `Error` 表示,代碼同另三套件(晚於 1.1.80);取得名單失敗每次嘗試通知一次並每秒重試,沒有可用之 `opt.error` 者於 `debug` 為 `true` 時每個行程提示一次(晚於 1.1.76);`opt.error`、`opt.reconn` 拋錯不影響重試與其後之呼叫,該錯誤仍浮現為未捕捉之例外;函數名稱以路徑判斷,互為前段者皆可呼叫且與名單次序無關,無法綁定之名稱與 `then`、`toJSON`(後者晚於 1.1.79;含其他寫法)整個略過而不留下空的上層;輸入只序列化一次,無法傳輸者不送出;可 `close()`,於回呼內或輸入序列化途中呼叫者亦同,其後不再通知任何回呼;上傳、下載模式已移除 | R9、R14、R18、R21、R22、R23、R26、R28、R31、R32、R36 | `api-client`、`api-client-guard`、`api-client-fail`、`api-nofuncs`、`api-callback`、`api-close-reentry`、`api-transfer`、`api-server`(整合) |
| 相依宣告與實際載入一致 | 完成;`@hapi/inert` 仍列出而 `src/` 不載入(使用端註冊所用) | R34 | `unit-deps` |

## 已知缺口與待辦


- `opt.routes` 之[須某權限]一類:待改用共用之把關套件時提供(R19)。
- 應用端自己掛在外部伺服器上之路由,其串流與請求本體由應用端自理(帳本 R30)。
- 不做之項目與理由見帳本〈不做〉與〈站點全集〉之 CH3、CH4、CH11;其餘觀察見〈已知限制與觀察〉。

## 最近一次驗證

### 改用共用核心(2027-01-02)

- 範圍:改用 `w-comor-core`(R39)、`opt.maxNodes`(R37)、`opt.getUserIdByToken`(R38)、使用者端之失敗值帶 `code`(R18)、`serverHapi` 之讀取(R3).Node v26.15.1、hapi 21.4.15、axios 1.23.0、wsemi 1.9.138、w-comor-core 1.0.1.
- 全套 `npm test`:943 案、0 失敗(`all` 1、`api-callback` 5、`api-client` 26、`api-client-fail` 18、`api-client-guard` 200、`api-clients` 10、`api-close-reentry` 14、`api-core` 6、`api-funcs` 6、`api-json` 10、`api-nodes` 6、`api-nofuncs` 39、`api-server` 389、`api-server-guard` 88、`api-server-setup` 64、`api-server-stream` 21、`api-transfer` 30、`api-user` 7、`unit-deps` 3).ESLint 0 錯.
- R37、R38、R18 與 `serverHapi` 之讀取之各案於改動前之 `src` 皆紅;`onClientChange` 之兩案只驗維持不變之行為,改動前亦綠.機械變異(本輪 `src/` 改動行,不抽樣):186 項,首輪被殺 175,補選測試檔重跑後轉被殺 1,等價 10,未處置 0.

### cm1884(2027-01-01)

- 範圍:`opt.funcs` 於建立時取一次(R33)、相依宣告之守門(R34)、執行中請求之計數與離開(R35)、失敗值不含 token(R36)、各種值之傳輸結果(README 之表,`api-json`)、`toJSON` 不綁定與網址之格式字元(R21).Node v26.15.1、hapi 21.4.15、axios 1.23.0、wsemi 1.9.134.
- 全套 `npm test`:935 案、0 失敗、連跑 2 次,依賴升為 wsemi 1.9.135 後主控另跑一次相同(`all` 1、`api-callback` 5、`api-client` 26、`api-client-fail` 18、`api-client-guard` 200、`api-clients` 10、`api-close-reentry` 14、`api-funcs` 6、`api-json` 10、`api-nofuncs` 39、`api-server` 389、`api-server-guard` 88、`api-server-setup` 64、`api-server-stream` 21、`api-transfer` 30、`unit-deps` 3、`unit-util` 11).ESLint 0 錯.
- 以改動前之 `src` 跑新增之案會紅;機械變異(本輪改動行,不抽樣):85 項,首輪全數被殺.

### cp1602(2026-12-26)

- 範圍:使用者端取得名單失敗而沒有可用之 `opt.error` 之提示(R31)、取名單失敗一律重試而建構之 Promise 不落定(R32).Node v26.15.1、wsemi 1.9.127.
- 全套 `npm test`:860 案、0 失敗(新增 `api-nofuncs` 39).改動檔 ESLint 0 錯.
- 以改動前之 `src` 跑新增之案會紅;7 項改動逐項改回皆使測試轉紅.`notifyNoFuncs` 內之已關閉判斷於本套件為第二層(`fail` 先判),兩層一併拿掉才轉紅.

### ex1533b(2026-12-26)

- 範圍:輸入與輸出只序列化一次、`getFuncs` 為保留名稱、不留空的上層、`close()` 之重入與其後之通知、網址與 `opt.funcs` 之檢查、陣列子類別(R6、R13、R18、R21、R22、R28、R29),應用端之串流與請求本體之處理(R30)。Node v26.15.1、hapi 21.4.14、axios 1.22.0、wsemi 1.9.127。
- 全套 `npm test` 現有 815 案(`all` 1、`api-callback` 5、`api-client-guard` 166、`api-client` 26、`api-close-reentry` 14、`api-server-guard` 88、`api-server-setup` 64、`api-server-stream` 21、`api-server` 389、`api-transfer` 30、`unit-util` 11) 0 失敗。ESLint 0 錯。
- 其後之獨立複審另修三處:頁面設有 `axios.defaults.responseType` 者照常取得名單與結果;HTTP 錯誤之本文為 `false`、`0` 者照交;與 api 同路徑而不同方法之自訂路由同樣經 `holdBody`。共補 6 案並加寬 3 案,皆先見其紅;全套 821 案、0 失敗。
- 以改動前之 `src` 跑新增之案會紅;29 項改動逐項改回皆使測試轉紅,惟 `notify` 於使用者端為第二層判定(兩個通知處在已關閉時都到不了),單獨拿掉不影響結果。
- 請求本體與串流之盤查:自建 175 格、掛入外部伺服器 75 格、伺服器時限 30 格、串流 51 格,本體之後另有內容者自建 360 格、掛入 264 格,服務皆照常。
- 機械變異檢查(相對本輪動工前之改動行與 `src/util/`,不抽樣):275 項,尚未執行(`src/util/` 58、使用者端 60、伺服端 157)。
- 更早之改動行(937 項)只判定過 71 項(2026-12-25),其餘 866 項未跑。
- 未驗:瀏覽器之 XHR adapter 與以頁面網址為基底之判定(只以替身測);`web.html` 只讀碼核對;`dist` 未重建(試打包可成)。
