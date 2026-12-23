# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 2026-12-22 錯誤回覆改用 wsemi `cvErr`、無法傳輸之回傳值、使用者端 `token`(ch1209)

- **換用共用函數前,先拿同一批值對「舊寫法」與「新函數」對拍**:任務表只列幾類差異、其餘寫「不變」,實際對拍出的差異多很多(`code`/`name` 為空字串即不帶、非字串 `message`、`Date`/`Map`/`Set`/`RegExp`/`Buffer`、`toJSON` 回傳 `undefined`、循環物件由 `[object Object]` 改送遮蔽後之內容、存取器拋錯)。README 之行為變更與既有斷言之改寫依對拍結果寫,不照抄任務表。
- **`JSON.stringify` 對函數、Symbol、`toJSON` 回傳 `undefined` 者不拋錯,只是省略鍵**:回覆缺 `output` 時,使用者端把它當成功 resolve `undefined`。只靠序列化之 `try/catch` 接不到,須在組回覆前另判;只對「有 `toJSON` 之物件」試序列化,否則一般物件會被序列化兩次(getter 被讀兩次)。以「計數 getter 只讀一次」之案釘住(`mutcheck` 之 `&&`→`||` 存活即缺此案)。
- **「回覆不含原始碼」用哨兵字串斷言**:被丟出之函數本文寫入固定哨兵,斷言連線上之原文不含哨兵、`function `、`\n    at `、`.mjs` 與帳密;只比函數全文會因跳脫而漏判。
- **檢查實際連線上之原文**:使用者端看到的是解析後之物件,憑證與原始碼是否外洩須以 `axios` 取原始回覆文字(`responseType: 'text'`)斷言。
- **交付前掃一次行內空白**:以「刪除行與新增行去全部空白後相同、去首尾空白後仍不同」之配對掃描 `git diff`;本次在被刪整段之下一行註解抓到少一格(`//report, `),lint 與測試皆不會發現。

## 2026-12-07 修正輪之續(authenticate/filterFuncs 嚴格、啟動與監聽函數失敗之回報)

- **要觀察「埠被占用」須用真實占用,不用替身拋錯**:以 `net.createServer().listen(0, '127.0.0.1')` 占住一個埠,再讓 `Hapi.server` 之包裝(`realHapiAtZero(port)`)把被測物傳入之 `port` 強制改為該埠,hapi 才會真的以 `EADDRINUSE` 拒絕 `start()`;訊息只取錯誤型別與 `code`(`(Error EADDRINUSE)`),不含埠號。另以 `routes` 無效(`server.route` 拋錯、訊息含路由文字)驗證「訊息不得回顯內容」。
- **執行期回報之出口不可綁 `debug`**:`getOptReader` 之 `rd.funLog` 只在 `opt.debug === true` 時非 null,執行期失敗(啟動、監聽函數)之回報須在未開 `debug` 時也到得了,故改以 `rd.read('funLog')` 取原值,是函數即呼叫、否則 `console.warn`;回報函數自身以 `try/catch` 包住,`funLog` 拋錯或 reject 皆不外溢(測試以 `process.on('unhandledRejection')` 計數)。
- **回報內容只放安全摘要**(規格〈診斷輸出與遮罩〉):`getDiagBriefErr(e, { format: 'text' })` 得 `(Error EADDRINUSE)`、`(TypeError)`、`(string)`、`(null)`、`(object)`,不含 `message`;測試以「祕密字串不出現在訊息」與「埠號不出現」斷言。
- **呼叫使用者回呼之固定寫法**:`try { Promise.resolve(fn(...)).catch(report) } catch (e) { report(e) }`——同步拋與回傳之 rejection 兩種皆接住;只寫其一,另一種會成為 unhandled rejection 或打斷請求。測試兩種各一案。
- **mocha 不會因 `unhandledRejection` 而失敗**:測試須自行 `process.on('unhandledRejection')` 收集,且收集前至少讓出兩次 `setImmediate`(拒絕之偵測在微任務清空之後);收集器可能對同一拒絕見到重複,以 `Set` 去重。
- **把某鍵由寬鬆改嚴格時,先 Grep 測試中餵該鍵無效值之案**:`authenticate`/`filterFuncs` 改為 `rd.strict` 後,原「K3 於 debug 下對無效值警告」之測試仍傳 `authenticate: 5, filterFuncs: 5` 而轉紅;須改傳其餘仍為寬鬆之鍵(同時核對其警告文字不變)。另原「`authenticate` 非函數即不驗證」之案改為只測 `undefined`/`null`(視為未給)。
- **建構子回傳控制把手之評估(結論:本輪不做)**:`new` 之建構子回傳物件會取代實例,看似可純加法;但要真正有用須定義 `close()` 之語意(外部傳入之 `serverHapi` 是否由本套件關閉、進行中請求、`start` 尚未完成即 `close` 之競態、`ready` 之 promise 於啟動失敗時之拒絕與 unhandled rejection 契約),且不帶 `new` 呼叫時 `this` 為 `undefined`(ESM 嚴格模式)。屬生命週期設計,依裁示只列報告,另案。
- **逐次回報而不去重**:持續失敗之監聽函數每次請求之開始與結束各回報一次(一請求兩行);未做節流,因去重須決定視窗與鍵,屬另案。README 之 Breaking changes 已寫明。
- **行為變更要寫明給依賴「崩潰即重啟」之使用者**:埠被占用過去使程序以 unhandled rejection 結束(程序管理員會重啟),現改為只回報、程序續活;README 建議於 `funLog` 內對 `reason === 'start'` 自行結束程序。

## 2026-12-07 讀 opt、port 嚴格、驗證與函數呼叫缺陷之修正輪

- **`cloneDeep(opt)` 會連外部傳入之 hapi 伺服器實例一併深拷貝**:複本之 `route()` 拋 `Cannot read private member #topo`,外部伺服器用法完全失效,而舊測試只有佔位案(`1 === 1`)從未走到。凡 opt 內可能含有私有欄位之實例(伺服器、連線、資料庫物件),一律保留參照、改以 `getOptReader` 逐鍵讀取,不複製 opt。
- **測試獨立啟動路徑:`Hapi.server` 可替換**。`@hapi/hapi` 為 CJS,`import Hapi from '@hapi/hapi'` 取得之是可寫之 `module.exports`,測試把 `Hapi.server` 暫換為(a)不綁埠之替身,可斷言傳入 hapi 之設定(`port` 型別與預設、`routes`、路由掛載順序);(b)包裝,改為綁 `127.0.0.1` 之 `port 0` 並於 `start()` 完成時通知,可對獨立啟動之伺服器發真實請求且不占固定埠。建構子不回傳把手,包裝同時是取得實例以便停止之唯一辦法。替換須在 `finally` 還原。
- **同一組行為案以 `mode`(外部伺服器 / 獨立啟動)各跑一次**:修前版之外部伺服器模式全部因 `#topo` 而紅,只有獨立啟動模式能對修前版取得「合法呼叫之行為不變」之正向對照(修前 21 過),兩者缺一不可。
- **驗證「請求永懸」與「unhandled rejection」**:`fetch` 加 `AbortSignal.timeout` 作有界等待(永懸即逾時而紅);unhandled rejection 以 `process.on('unhandledRejection')` 收集,斷言前讓出事件迴圈兩次,且對收集結果去重(同一拒絕會收到兩次)。
- **`async` 函數內 `try { return fn() } catch` 不會接住 `fn()` 回傳之 rejected promise**,須 `return await fn()`。驗證函數之 try/catch 即屬此形(變異「刪 await」被『reject 之請求回 200』之案擊殺)。
- **wsemi `getOptReader` 之警告每行程每 tag 每鍵只出一次**:測試 `opt.debug` 之警告前先 `getOptReader.resetWarned()`;未開 `debug` 者不得有任何警告(另有一案以 `console.warn` 替身斷言)。
- **`rd.strictInt('port', 8080, { use: 'port' })`**:`use:'port'` 為 1~65535,故 `0`、`''`、`false` 現在都被拒(舊版皆取 8080);整數字串轉為數值(`' 8083 '`、`'8084.0'` 皆收)。
- **wsemi `arrHas(vtar, vhas)` 把陣列 `vhas` 當集合**(任一元素在 `vtar` 內即 true),函數名稱判定不可用它;改 `isestr(func) && funcs.includes(func)`。
- **autocrlf 與混合換行**:此庫工作樹為 CRLF 與 LF 混合(`git ls-files --eol` 顯示 `w/mixed`),以 Write 整檔改寫為 LF 後 `git diff` 仍只顯示實質改動(索引為 LF)。
- **機械變異檢查(`mutcheck`)之存活者多為等價**:回呼型選項以 `rd(key, null, isfun, …)` 讀取後僅經 `isfun` 判定使用者,其預設 `null` 變 `undefined` 不可觀察;`Object.assign({}, undefined)` 為 `{}`;`packErr` 之初值被每條路徑覆蓋;`authenticate` 之 catch 回 `false` 或 `undefined` 對 `if (vd)` 同為假。判等價時附可重跑之證據(Grep 使用處皆在 `isfun` 之後、單行 `node -e`),不以「看起來一樣」記錄。
- **唯讀外審派工**:審查者即使被明寫「不得用 shell」,仍可能先呼叫 `pwd`;唯讀鎖之 `bash: ask` 被自動拒絕會使整個工作階段結束(離開碼 0,轉接器回 `errorType: 'denied'`)。派工即給 `continueLoopOnDeny: true`,並於提示詞寫明以 Glob 列目錄。
- **外審 `finish_reason=length`(轉接器回 `errorType: 'incomplete'`)**:審查者讀完十餘個檔後,在彙整步驟之推理用滿 32000 token 而無任何可見輸出(前幾步推理各只有數十 token,到彙整才暴增)。它不是額度用盡,不改派 Go;對策是把審查拆成兩個較窄之任務(程式本體、測試與文件),各限讀取次數與報告字數,並於提示詞明寫「讀完立即作答、不要寫出全部思路」,兩個任務各約 4~8 分鐘完成。
- **回應物件若直接取自請求本文(`req.payload`),新增之傳輸欄位須先清除請求夾帶者**:`reject` 為本輪新增之傳輸欄位,舊版回應回顯請求之全部欄位,請求夾 `reject: true` 會使成功之呼叫被使用者端當成拒絕;`delete data['reject']` 置於 `execFunction` 開頭。
- **錯誤封裝函數本身不得再拋錯**:`String(err)` 對 null 原型物件、`toString` 或 `message` 存取器拋錯者會拋出,而 `JSON.stringify` 對循環物件亦拋錯,兩者疊用時 `catch` 內之 `String(err)` 再拋(探測確認:null 原型之循環物件、`toString` 拋錯之循環物件、`message` 存取器拋錯之 `Error` 三種)。`packErr` 外層再包一層 `try/catch`,最後退回固定之 `unknown error`。
- **以「opt 淺層複本」傳給回呼時,複製要容許存取器拋錯**:`Object.assign({}, opt)` 會觸發全部可列舉存取器;`getOptReader` 對拋錯之存取器取預設(視為未給),複製卻不容許,同一個鍵便出現兩種處置。僅在需要時(有給回呼)才複製,且複製失敗時退回只帶生效之設定。
- **修前紅之取法**:`tmp/<案名>/pre/` 放修前之 `src/`(此庫 `src/` 修前即 HEAD)與新測試,自專案根以 `mocha tmp/<案名>/pre/test/…` 執行:裸名匯入(`@hapi/hapi`、`wsemi`)自 `tmp` 向上解析到專案根之 `node_modules`,不需目錄連結。
