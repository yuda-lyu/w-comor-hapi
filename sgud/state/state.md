# 狀態(現況)

本檔記載已開發功能之最新狀態(只記現況,不寫過程;過程寫入`sgud/exp/experience.md`).規則帳本為藍圖(`sgud/rule/rulebook.md`),兩者比對即知尚未做到者.

更新日:2026-12-07.套件版本 1.1.60(2026-12-07 發布,含第 975 項 ch975、ch975b 之改動).

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| 伺服器端獨立啟動(`new WComorHapiServer(opt)` 自建 hapi 伺服器) | 完成;`port` 給了而無效即拒,未給取 8080;啟動失敗(埠被占用、`routes` 無效、`Hapi.server` 拋錯)不成為 unhandled rejection,交 `opt.funLog` 或 `console.warn` 回報,建構子仍不回傳把手 | R2、R12 | `test/api-server.test.mjs`(`Hapi.server` 替身與包裝;被占用之埠以本機 net 伺服器重現) |
| 伺服器端掛入外部 hapi 伺服器(`opt.serverHapi`) | 完成(舊版因 `cloneDeep` 而完全不可用) | R1、R3 | `test/api-server.test.mjs` |
| 驗證(`opt.authenticate`) | 完成;拋錯、reject 為不通過,支援非 Promise 回傳;給了而非函數即於建構時拋 `invalid opt.authenticate: must be a function`(`undefined`、`null` 為未給) | R4、R11 | `test/api-server.test.mjs` |
| 依 token 過濾可用函數(`opt.filterFuncs`) | 完成;每次 `getFuncs` 與每次呼叫皆依該 token 計算並驗證;給了而非函數即於建構時拋 `invalid opt.filterFuncs: must be a function` | R5、R11 | `test/api-server.test.mjs` |
| 函數呼叫與錯誤處置 | 完成;拋錯或 reject 回 `{ err, name?, code? }` 加 `reject: true`(拋出值無法轉為字串時 `err` 為 `unknown error`);請求夾帶之 `reject` 欄位清除;固定詞彙之錯誤訊息(`can not find function`、`can not authenticate token`) | R6、R7、R8 | `test/api-server.test.mjs` |
| 使用者端(`WComorHapiClient`) | 完成;opt 不寫回、`funcs` 須為陣列、遇 `reject: true` 即 reject;`token` 非字串取預設 `'*'`(裁示維持) | R1、R7、R9 | `test/api-client.test.mjs`、`test/api-server.test.mjs`(整合) |
| `onClientChange(clients, opt)` | 完成;`opt` 為生效設定之淺層複本(僅在給了 `onClientChange` 時複製,複製遇拋錯之存取器則只帶生效之 `port`、`apiName`、`routes`);監聽函數拋錯或回傳之 rejection 不影響請求,交 `opt.funLog` 或 `console.warn` 回報(`reason: 'onClientChange'`) | R10、R12 | `test/api-server.test.mjs` |

## 已知缺口與待辦

- 不做之站點(CH3、CH4、CH11、CH12)與觀察到而未處置者,見帳本〈站點全集〉與〈已知限制與觀察〉。
- 主控 2026-12-07 之裁示皆已落地或有結論(見帳本〈已裁示〉):`authenticate`/`filterFuncs` 非函數即拒、`can not find function`、啟動失敗與 `onClientChange` 失敗之回報;使用者端 `token` 非字串與函數 resolve `undefined` 之 `output` 維持不變。
- 伺服器建構子不回傳控制把手(無法關閉獨立啟動之伺服器):評估為生命週期設計(`close()`、`ready`、外部伺服器之所有權、`new` 之回傳值取代實例),依裁示本輪不做,評估見帳本〈已知限制與觀察〉第一則;若要做須另案。

## 最近一次驗證

- 2026-12-07(最末修正輪,`authenticate`/`filterFuncs` 嚴格、`can not find function`、啟動與 `onClientChange` 失敗回報):
  - 全套(`npm test`,3 檔)238 案全綠(`all.test.mjs` 1 案為佔位);兩新測試檔序列(`--no-parallel`)237 案全綠。
  - 另一種配置(複本之根為 `npm --prefix` 目標、平行)238 案全綠;兩新檔序列連跑 10 次(各 237 案)、全套(`npm test` 配置,平行)連跑 6 次(各 238 案)皆全綠、無偶發。
  - 修前紅:本輪之前之 `src` 跑同一批新測試(`api-server`,215 案)為 117 過 98 敗;敗者依成因為詞彙 48、`authenticate`/`filterFuncs` 非函數 33、`onClientChange` 8、啟動失敗 9,無未歸類者;過者為正向對照(未給、函數、`undefined`/`null`、成功啟動不回報等)。
  - 機械變異檢查(`mutcheck`,只涵蓋本輪改動行,共 52 個變異):`killed 49/52 survived 3 timeout 0`;存活 3 個皆為等價變異(`rd` 回呼型選項之預設值 `null`↔`undefined`,其後之全部使用處皆先經 `isfun`,二者皆為 `false`)。
- 已發布 1.1.60(2026-12-07;主控重跑全套 238 通過)。
- ESLint(`src/` 兩檔與 `test/api-server.test.mjs`、`test/api-client.test.mjs`、`test/tools/hapiHelper.mjs`):0 錯;`src/WComorHapiServer.mjs` 有 3 個 `object-shorthand` 警告,皆為修前即有(HEAD 同為 3 個,位於本輪未改之行),本輪未新增、未處理。
