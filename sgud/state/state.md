# 狀態(現況)

本檔記載已開發功能之最新狀態(只記現況,不寫過程;過程寫入`sgud/exp/experience.md`).規則帳本為藍圖(`sgud/rule/rulebook.md`),兩者比對即知尚未做到者.

更新日:2026-12-26.套件版本 1.1.76(驗證早於本體、回覆形狀、`gate`、關閉等改動,晚於 1.1.75),須 wsemi ≥ 1.9.127;取得名單失敗之提示(R31)晚於 1.1.76,尚未發布.伺服端與使用者端須同時升級.

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| 伺服器端獨立啟動 | 完成;建構子回傳 Promise,開始監聽後 resolve `{ port, close }`,啟動失敗以原錯誤 reject;`port`(0~65535)與 `host` 給了而無效即拒 | R2、R21 | `api-server`、`api-server-setup` |
| 伺服器端掛入外部 hapi 伺服器(`opt.serverHapi`) | 完成;建構當下掛載,resolve `{ port: null, close }`;`close()` 不停止該伺服器,本套件之路由其後回 503,重複呼叫與重入皆得同一個 Promise;該伺服器以 `routes.ext` 設之擴充對 api 路由照常生效 | R1、R3、R21、R25 | `api-server`、`api-server-setup`、`api-server-guard`、`api-close-reentry` |
| 請求目標不含路徑者回 400(自建與外部伺服器) | 完成 | R27 | `api-server-guard` |
| 驗證(`opt.authenticate`) | 完成;權杖由標頭 `Authorization` 取得,於讀取本體前驗證,恰為 `true` 才通過,不通過為 HTTP 401;非同步者以 `opt.checkTimeoutMs` 限時;未給者放行並提示一次 | R4、R11、R15、R20 | `api-server-guard`、`api-server`、`api-server-setup` |
| 依 token 過濾可用函數(`opt.filterFuncs`) | 完成;每次 `getFuncs` 與每次呼叫(含不存在之函數)皆先執行;失敗為 `can not filter functions` | R5、R11 | `api-server`、`api-server-setup` |
| 請求本體之限制 | 完成;只收 JSON、上限 `opt.maxMessageBytes`(預設 100 MB)、收完本體有時限.JSON 之元素數沒有獨立上限(D3 未完全滿足) | R16 | `api-server-guard` |
| 函數呼叫與回覆 | 完成;回覆一律為 JSON,鍵只有 `output` 與 `reject`,不含請求內容;函數之回傳值只序列化一次,無法傳輸與序列化後消失者為 `can not serialize output`;凡函數沒有正常完成者皆帶 `reject: true`;HTTP 錯誤之本文為同一形狀,另組回覆而不改寫錯誤物件 | R6、R7、R8、R13、R17、R18 | `api-server-guard`、`api-server`、`api-transfer`、`unit-util` |
| `getFuncs` 為保留名稱 | 完成;`opt.funcs` 有同名者不列入名單、不執行,啟動時提示一次 | R29 | `api-transfer` |
| 應用端交出之串流開啟或關閉失敗時服務照常;請求本體之後還有不合語法之內容者回 400 而服務照常 | 完成;前者只包自建伺服器之 `opt.routes`,後者自建伺服器之全部路由,外部伺服器只及於本套件之 api 路由 | R30 | `api-server-stream` |
| 自訂路由(`opt.routes`) | 部分;須寫 `gate`:`'public'` 與 `'login'` 已提供,[須某權限]未提供(由處理函數自行判斷) | R19、R24 | `api-server-setup` |
| `onClientChange(clients, opt)` | 完成;只計已通過驗證之請求,`clients` 與 `opt` 為複本,`headers` 不含權杖,`info` 為純資料複本 | R10、R12 | `api-server`、`api-server-setup` |
| 診斷(`opt.funLog`、`opt.logDetail`) | 完成;第 1、2 引數不含錯誤訊息文字,第 3 引數為遮憑證後之錯誤 | R12、R20 | `api-server-setup`、`api-server-guard` |
| 使用者端(`WComorHapiClient`) | 完成;`token`、`url` 給了而無效即拒,`url` 帶使用者名稱或密碼者、去頭尾空白後仍含空白或控制字元者亦拒;網址無效依網址本身判定;權杖與本體不受全域攔截器與 `axios.defaults.auth` 影響;被拒之呼叫 reject;取得名單失敗每次嘗試通知一次並每秒重試,沒有可用之 `opt.error` 者於 `debug` 為 `true` 時每個行程提示一次(晚於 1.1.76);`opt.error`、`opt.reconn` 拋錯不影響重試與其後之呼叫,該錯誤仍浮現為未捕捉之例外;函數名稱以路徑判斷,互為前段者皆可呼叫且與名單次序無關,無法綁定之名稱與 `then`(含其他寫法)整個略過而不留下空的上層;輸入只序列化一次,無法傳輸者不送出;可 `close()`,於回呼內或輸入序列化途中呼叫者亦同,其後不再通知任何回呼;上傳、下載模式已移除 | R9、R14、R18、R21、R22、R23、R26、R28、R31、R32 | `api-client`、`api-client-guard`、`api-nofuncs`、`api-callback`、`api-close-reentry`、`api-transfer`、`api-server`(整合) |

## 已知缺口與待辦

- JSON 元素數之獨立上限:待 wsemi 提供計數函數後,同族四套件同改(帳本〈已知限制與觀察〉)。
- `opt.routes` 之[須某權限]一類:待改用共用之把關套件時提供(R19)。
- 應用端自己掛在外部伺服器上之路由,其串流與請求本體由應用端自理(帳本 R30)。
- 不做之項目與理由見帳本〈不做〉與〈站點全集〉之 CH3、CH4、CH11、CH12;其餘觀察見〈已知限制與觀察〉。

## 最近一次驗證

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
