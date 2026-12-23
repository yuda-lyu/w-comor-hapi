# 狀態(現況)

本檔記載已開發功能之最新狀態(只記現況,不寫過程;過程寫入`sgud/exp/experience.md`).規則帳本為藍圖(`sgud/rule/rulebook.md`),兩者比對即知尚未做到者.

更新日:2026-12-22.套件版本 1.1.74;下列第 1209、1218 項(錯誤回覆改用 wsemi `cvErr`、無法傳輸之回傳值、使用者端 `token`)之改動晚於 1.1.74,須 wsemi ≥ 1.9.122(`cvErr` 之起始版).

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| 伺服器端獨立啟動(`new WComorHapiServer(opt)` 自建 hapi 伺服器) | 完成;`port` 給了而無效即拒,未給取 8080;啟動失敗(埠被占用、`routes` 無效、`Hapi.server` 拋錯)不成為 unhandled rejection,交 `opt.funLog` 或 `console.warn` 回報,建構子仍不回傳把手 | R2、R12 | `test/api-server.test.mjs`(`Hapi.server` 替身與包裝;被占用之埠以本機 net 伺服器重現) |
| 伺服器端掛入外部 hapi 伺服器(`opt.serverHapi`) | 完成(舊版因 `cloneDeep` 而完全不可用) | R1、R3 | `test/api-server.test.mjs` |
| 驗證(`opt.authenticate`) | 完成;拋錯、reject 為不通過,支援非 Promise 回傳;給了而非函數即於建構時拋 `invalid opt.authenticate: must be a function`(`undefined`、`null` 為未給) | R4、R11 | `test/api-server.test.mjs` |
| 依 token 過濾可用函數(`opt.filterFuncs`) | 完成;每次 `getFuncs` 與每次呼叫皆依該 token 計算並驗證;給了而非函數即於建構時拋 `invalid opt.filterFuncs: must be a function` | R5、R11 | `test/api-server.test.mjs` |
| 函數呼叫與錯誤處置 | 完成;拋錯或 reject 回 wsemi `cvErr` 之 `{ err, name?, code? }` 加 `reject: true`(憑證遮蔽、拋出函數為 `[Function]`、不含 stack 與 cause);回傳值無法經 JSON 傳輸(函數、Symbol、`toJSON` 回傳 `undefined`、BigInt、循環參照、`toJSON` 拋錯)回 `{ err: 'can not serialize output' }` 加 `reject: true`,回傳 `undefined` 者回覆不帶 `output`;請求夾帶之 `reject` 欄位清除;固定詞彙之錯誤訊息(`can not find function`、`can not authenticate token`、`can not serialize output`) | R6、R7、R8、R13 | `test/api-server.test.mjs` |
| 使用者端(`WComorHapiClient`) | 完成;opt 不寫回、`funcs` 須為陣列、遇 `reject: true` 即 reject;`opt.token` 給了而無效(含 `opt` 非一般物件)即 reject 建構之 Promise(不連線、不起計時器),未給取 `'*'` | R1、R7、R9、R14 | `test/api-client.test.mjs`、`test/api-server.test.mjs`(整合) |
| `onClientChange(clients, opt)` | 完成;`opt` 為生效設定之淺層複本(僅在給了 `onClientChange` 時複製,複製遇拋錯之存取器則只帶生效之 `port`、`apiName`、`routes`);監聽函數拋錯或回傳之 rejection 不影響請求,交 `opt.funLog` 或 `console.warn` 回報(`reason: 'onClientChange'`) | R10、R12 | `test/api-server.test.mjs` |

## 已知缺口與待辦

- 不做之站點(CH3、CH4、CH11、CH12)與觀察到而未處置者,見帳本〈站點全集〉與〈已知限制與觀察〉。
- 主控之裁示皆已落地或有結論(見帳本〈已裁示〉);函數 resolve `undefined` 之回覆不帶 `output`(維持)。
- 使用者端下載模式(`input.mode === 'download file'`,axios `responseType: 'blob'`):成功與失敗之呼叫皆 resolve `undefined`,`reject` 旗標讀不到(修前即然),見帳本〈已知限制與觀察〉。
- 伺服器建構子不回傳控制把手(無法關閉獨立啟動之伺服器):評估為生命週期設計(`close()`、`ready`、外部伺服器之所有權、`new` 之回傳值取代實例),依裁示不做,評估見帳本〈已知限制與觀察〉第一則;若要做須另案。

## 最近一次驗證

### ch1209(2026-12-22)

- 全套(`npm test`,3 檔)413 案全綠,連跑無偶發;序列配置之複本目錄亦 413 案全綠;`api-server`(386 案)、`api-client`(26 案)各單獨連跑 20 次無紅。
- 修前紅:改前之 `src` 跑同一批新測試為 287 過 124 敗,敗者皆為本輪改變之行為。
- `mutcheck`(只涵蓋本輪改動行,48 個變異):46 殺;存活 2 者其一補案後轉殺,其一等價。
- ESLint 0 錯(`src/WComorHapiServer.mjs` 之 3 個 `object-shorthand` 警告為修前即有)、JSDoc 無 ERROR、readme-lint 通過。
