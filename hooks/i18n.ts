import type { EngineInterface } from 'claude-code'

export type Locale = 'zh-TW' | 'en'

// Every message in both languages, zh-TW then en.
const WORDS = {
  // ---- shared words ----
  'common.back': ['返回', 'Back'],
  'common.jump': ['跳轉', 'Jump'],
  'common.refresh': ['重新整理', 'Refresh'],
  'common.resume': ['繼續', 'Resume'],
  'common.pause': ['暫停', 'Pause'],
  'common.loading': ['讀取中…', 'Loading…'],
  'common.computing': ['計算中…', 'Computing…'],
  'common.binary': ['二進位', 'binary'],
  'common.none': ['（無）', '(none)'],
  'common.other': ['其他', 'Other'],
  'common.main': ['主線', 'Main'],
  'common.unpriced': ['未計價', 'unpriced'],
  'common.noId': ['(無 id)', '(no id)'],
  'common.more': ['… 還有 {n} 個', '… {n} more'],
  'common.runs': ['{n} 次', '×{n}'],
  'common.avg': ['平均 {v}', 'avg {v}'],
  'common.listSep': ['、', ', '],

  // ---- tabs and page titles ----
  'tab.now': ['現況', 'Now'],
  'tab.log': ['事件流', 'Events'],
  'tab.stats': ['統計', 'Stats'],
  'tab.fleet': ['艦隊', 'Fleet'],
  'tab.changes': ['異動', 'Changes'],
  'tab.tasks': ['任務', 'Tasks'],
  'tab.lessons': ['教訓', 'Lessons'],
  'title.subagents': ['子代理', 'Subagents'],
  'title.inflight': ['進行中', 'In flight'],
  'title.recent': ['最近事件', 'Recent events'],
  'title.dispatchLog': ['派工紀錄', 'Dispatch log'],
  'title.quota': ['額度', 'Quota'],
  'title.noChanges': ['沒有異動', 'No changes'],

  // ---- the reactor and backdrop pictures ----
  'alt.reactorOn': ['反應爐運轉中', 'Reactor running'],
  'alt.reactorOff': ['反應爐待機', 'Reactor on standby'],
  'alt.backdrop': ['背景', 'Backdrop'],
  'alt.lastHourOf': ['{label} 最近一小時', '{label} over the last hour'],
  'alt.lastHour': ['最近一小時', 'Last hour'],
  'alt.hourlyToday': ['今日每小時', 'Hourly today'],
  'alt.herdrOff': ['herdr 未連線', 'herdr not connected'],

  // ---- the main line and the squad ----
  'main.running': ['● 執行中', '● Running'],
  'main.working': ['● 運作中', '● Working'],
  'main.idle': ['○ 閒置', '○ Idle'],
  'squad.empty': ['還沒有派工。派出 subagent 後這裡會即時顯示。', 'Nothing dispatched yet. Subagents show up here live once dispatched.'],
  'squad.running': ['執行中 ({n})', 'Running ({n})'],
  'squad.stale': ['失聯 ({n})', 'Lost ({n})'],
  'squad.finished': ['已完成 ({n})', 'Finished ({n})'],
  'squad.headRunning': ['▶{n} 執行中', '▶{n} running'],
  'squad.headDone': ['{n} 完成', '{n} done'],
  'squad.headFailed': ['{n} 失敗', '{n} failed'],
  'squad.headStale': ['?{n} 失聯', '?{n} lost'],
  'squad.desktopHead': ['▶{n} 執行中 · {done} 完成', '▶{n} running · {done} done'],
  'squad.moreRows': ['… 還有 {n} 列未顯示', '… {n} more {n|row|rows} not shown'],
  'wf.agents': ['{n} 個', '{n} {n|agent|agents}'],
  'wf.running': ['執行中', 'running'],
  'wf.done': ['完成', 'done'],
  'wf.failed': ['失敗', 'failed'],
  'wf.stale': ['失聯', 'lost'],
  'inflight.idle': ['目前沒有執行中的工具呼叫', 'No tool calls running'],
  'inflight.count': ['{n} 個', '{n} {n|call|calls}'],

  // ---- the stats page ----
  'stats.moreKinds': ['… 還有 {n} 種', '… {n} more'],
  'stats.noPriced': ['沒有可計價的模型', 'No priced models'],
  'stats.noSubagents': ['還沒有 subagent', 'No subagents yet'],
  'stats.noModelUsage': ['還沒有模型用量', 'No model usage yet'],
  'stats.modelTable': ['| 模型 | 比例 | 次數 |', '| Model | Share | Count |'],
  'stats.dispatches': ['{n} 次派工', '{n} {n|dispatch|dispatches}'],
  'role.empty': ['這個角色還沒有派工', 'Nothing dispatched to this role yet'],

  // ---- a subagent's detail ----
  'field.type': ['類型', 'Type'],
  'field.model': ['模型', 'Model'],
  'field.status': ['狀態', 'Status'],
  'field.task': ['任務', 'Task'],
  'field.started': ['開始', 'Started'],
  'field.elapsed': ['耗時', 'Elapsed'],
  'field.cache': ['快取', 'Cache'],
  'field.workspace': ['工作區', 'Wkspace'],
  'field.dir': ['目錄', 'Dir'],
  'field.idle': ['閒置', 'Idle'],
  'field.today': ['今日', 'Today'],
  'field.recentTools': ['近期工具', 'Tools'],
  'field.lastPrompt': ['最後提問', 'Prompt'],
  'field.lastReply': ['最後回覆', 'Reply'],
  'detail.tokens': ['輸入 {input} · 輸出 {output}', 'in {input} · out {output}'],
  'detail.cacheRead': ['讀取 {n}', 'read {n}'],
  'detail.cacheWrite': ['寫入 {n}', 'write {n}'],
  'detail.agentIndex': [' · 第 {n} 個', ' · #{n}'],

  // ---- event lists ----
  'log.noCalls': ['還沒有工具呼叫', 'No tool calls yet'],
  'log.paused': ['⏸ 已暫停 · 新增 {n} 則', '⏸ Paused · {n} new'],
  'log.total': ['{total}/{max} 則', '{total}/{max} {max|event|events}'],
  'log.count': ['{n} 則', '{n} {n|event|events}'],
  'log.thisSubagent': [' · 這個 subagent', ' · this subagent'],
  'log.subagentNoCalls': ['這個 subagent 還沒有工具呼叫', 'This subagent has made no tool calls yet'],
  'col.time': ['時間', 'Time'],
  'col.who': ['誰', 'Who'],
  'col.tool': ['工具', 'Tool'],
  'col.desc': ['描述', 'Description'],
  'col.took': ['耗時', 'Took'],
  'col.result': ['結果', 'Out'],

  // ---- the fleet ----
  'fleet.scanning': ['掃描艦隊中…', 'Scanning the fleet…'],
  'fleet.empty': ['艦隊目前沒有 Claude session', 'No Claude sessions in the fleet'],
  'fleet.moreSuits': ['… 還有 {n} 艘', '… {n} more'],
  'fleet.needsHerdr': ['需要 herdr：艦隊頁從 herdr 讀取所有 Claude session', 'Needs herdr: the fleet page reads every Claude session from herdr'],
  'fleet.needsHerdrShort': ['需要 herdr', 'Needs herdr'],
  'fleet.herdrHint': [
    '在 herdr 裡執行 Claude Code（HERDR_ENV=1）後，這裡會列出每個 session 的狀態、今日用量與額度。',
    "Run Claude Code inside herdr (HERDR_ENV=1) and each session's status, today's usage and quota are listed here.",
  ],
  'fleet.toolCount': ['{n} 次工具', '{n} tool {n|call|calls}'],
  'fleet.tools': ['{n} 次', '{n} {n|call|calls}'],
  'fleet.suits': [' 艘', ' {n|suit|suits}'],
  'fleet.retirable': [' 艘可退役', ' retirable'],
  'fleet.jumpFailed': ['跳轉失敗：{why}', 'Jump failed: {why}'],
  'fleet.herdrNoReply': ['herdr 沒有回應', 'herdr did not respond'],

  // ---- the changes page ----
  'changes.modeSession': ['本次 session', 'This session'],
  'changes.modeSessionShort': ['本 session', 'This session'],
  'changes.modeUnpushed': ['未推送', 'Unpushed'],
  'changes.modeCommits': ['提交', 'Commits'],
  'changes.files': ['{n} 檔', '{n} {n|file|files}'],
  'changes.moreFiles': ['… 還有 {n} 檔', '… {n} more {n|file|files}'],
  'changes.moreLines': ['… 還有 {n} 行', '… {n} more {n|line|lines}'],
  'changes.noFiles': ['這個 session 還沒改過檔案', 'No files changed in this session yet'],
  'changes.noRepos': ['這個 session 還沒碰過任何 git repo', 'No git repo touched in this session yet'],
  'changes.removedNamed': ['{name} 已移除（{n} 檔）', '{name} removed ({n} {n|file|files})'],
  'changes.removed': ['已移除（{n} 檔）', 'Removed ({n} {n|file|files})'],
  'changes.noUnpushed': ['沒有未推送的改動', 'No unpushed changes'],
  'changes.noDiff': ['沒有差異', 'No differences'],
  'changes.deleted': ['已刪除', 'deleted'],
  'changes.vsHead': ['對 HEAD', 'vs HEAD'],
  'changes.untracked': [' (新)', ' (new)'],
  'changes.notGit': ['(非 git)', '(not git)'],

  // ---- repos, commits, branches, stashes, worktrees ----
  'repo.scanning': ['掃描 repo 中…', 'Scanning repos…'],
  'repo.notFound': ['找不到 repo', 'No repo found'],
  'repo.more': ['… 還有 {n} 個 repo', '… {n} more {n|repo|repos}'],
  'repo.viewCommits': ['提交', 'Commits'],
  'repo.viewBranches': ['分支', 'Branches'],
  'repo.noCommits': ['這個 repo 還沒有 commit', 'This repo has no commits yet'],
  'remote.loading': ['讀取 remote 中…', 'Loading remotes…'],
  'remote.none': ['沒有 remote', 'No remotes'],
  'remote.more': ['還有 {n} 個 remote', '{n} more {n|remote|remotes}'],
  'remote.neverFetched': ['從未 fetch', 'never fetched'],
  'remote.fetching': ['fetch 中…', 'fetching…'],
  'branch.none': ['沒有分支', 'No branches'],
  'branch.noUpstream': ['無 upstream', 'no upstream'],
  'branch.merged': ['已 merge', 'merged'],
  'branch.more': ['還有 {n} 個分支', '{n} more {n|branch|branches}'],
  'branch.active': ['進行中 {n}', 'Active {n}'],
  'branch.remoteOnly': ['只在遠端', 'Remote only'],
  'branch.count': ['{n} 個', '{n}'],
  'branch.goneNote': ['（遠端已刪，多半已 merge）', ' (deleted on the remote, most likely merged)'],
  'stash.shared': ['stash 由這個 repo 的所有 worktree 共用', 'Stashes are shared by every worktree of this repo'],
  'stash.none': ['沒有 stash', 'No stashes'],
  'stash.noFiles': ['這個 stash 沒有檔案', 'This stash has no files'],
  'worktree.none': ['沒有 worktree', 'No worktrees'],
  'worktree.missing': ['已不存在', 'missing'],
  'worktree.clean': ['乾淨', 'clean'],
  'commit.noFiles': ['這個 commit 沒有改檔案', 'This commit changed no files'],

  // ---- relative time ----
  'time.justNow': ['剛剛', 'just now'],
  'time.minutesAgo': ['{n} 分鐘前', '{n}m ago'],
  'time.hoursAgo': ['{n} 小時前', '{n}h ago'],
  'time.yesterday': ['昨天', 'yesterday'],
  'time.daysAgo': ['{n} 天前', '{n}d ago'],
  'time.monthsAgo': ['{n} 個月前', '{n}mo ago'],
  'time.yearsAgo': ['{n} 年前', '{n}y ago'],

  // ---- git errors ----
  'err.failed': ['{what} 失敗', '{what} failed'],
  'err.fetchTimeout': ['fetch 逾時', 'fetch timed out'],
  'err.noOriginal': ['無原始內容', 'No original content'],
  'err.noOrigin': ['找不到 origin，只比 HEAD', 'No origin found; comparing with HEAD only'],
  'err.mergeBase': ['merge-base 失敗，只比 HEAD', 'merge-base failed; comparing with HEAD only'],
  'err.boardWrite': ['看板暫時無法寫入', 'The board cannot be written right now'],

  // ---- cost ----
  'cost.saved': ['省{pct}%', 'saved {pct}%'],
  'cost.over': ['多花{pct}%', '{pct}% over'],
  'health.loop': ['⚠繞圈 ', '⚠looping '],
  'health.stuck': ['⚠卡住 ', '⚠stuck '],

  // ---- /jarvis ----
  'pane.rcNote': [
    'Remote Control 的 Desktop／手機檢視目前不顯示 mod 面板，請在終端機或 Desktop 本機 session 查看',
    "Remote Control's Desktop/mobile views do not show mod panes yet; check the terminal or a local Desktop session",
  ],
  'pane.openFailed': ['Jarvis 面板開啟失敗', 'Failed to open the Jarvis pane'],
  'pane.opened': ['Jarvis 面板已開啟', 'Jarvis pane opened'],
  'pane.openedTerminal': ['Jarvis 面板已在終端機開啟（{note}）', 'Jarvis pane opened in the terminal ({note})'],
  'pane.noSurface': ['沒有可放面板的畫面', 'there is no screen to place the pane on'],
  'pane.noRoom': [
    '畫面暫時放不下面板，條件滿足後會自動顯示（引擎原因：{reason}）',
    'the screen has no room for the pane right now; it shows up once there is (engine reason: {reason})',
  ],
  'pane.notPlaced': ['Jarvis 面板已開啟，但還沒放上畫面：{why}', 'Jarvis pane opened but not placed on screen yet: {why}'],
  'pane.notPlacedNote': ['Jarvis 面板已開啟，但還沒放上畫面：{why}（{note}）', 'Jarvis pane opened but not placed on screen yet: {why} ({note})'],

  // ---- the task board, as drawn ----
  'tasks.empty': ['還沒有任務。送出請求後，這裡會列出正在做、預計要做和做完的事。', 'No tasks yet. Send a request and its work is listed here.'],
  'tasks.running': ['進行中', 'In progress'],
  'tasks.planned': ['預計', 'Planned'],
  'tasks.done': ['已完成', 'Done'],
  'tasks.wordRunning': ['進行中', 'Active'],
  'tasks.wordPlanned': ['預計', 'Later'],
  'tasks.wordDone': ['完成', 'Done'],
  'tasks.moreRows': ['還有 {n} 列', '{n} more {n|row|rows}'],
  'tasks.moreAbove': ['上面還有 {n} 列', '{n} more {n|row|rows} above'],
  'tasks.counts': [
    '{itemsDone}/{items} 項目 · 細項 {subtasksDone}/{subtasks}',
    '{itemsDone}/{items} items · subtasks {subtasksDone}/{subtasks}',
  ],
  'tasks.builtin': ['內建任務', 'Built-in tasks'],
  'member.waiting': ['等待', 'wait'],
  'member.done': ['完成', 'done'],
  'member.failed': ['失敗', 'fail'],
  'member.stale': ['失聯', 'lost'],

  // ---- the task board, as the model reads it ----
  'board.empty': ['任務看板是空的。', 'The task board is empty.'],
  'board.head': ['任務看板（{counts}）', 'Task board ({counts})'],
  'board.current': ['（本輪請求）', ' (current request)'],
  'board.removed': ['已刪除 {id}', 'Removed {id}.'],
  'board.doneHidden': [
    '另有 {n} 個已完成項目未列出；list 帶 all: true 看全部',
    '{n} {n|completed item|completed items} not shown; list with all: true to see them.',
  ],
  'board.notFound': ['找不到 {id}：id 是項目（如 "2"）或細項（如 "2.3"）', 'Not found: {id}. An id names an item (like "2") or a subtask (like "2.3")'],
  'board.itemNotFound': ['找不到項目 {id}', 'Item {id} not found'],
  'board.toNeedsSubtasks': ['add 帶 to 時，subtasks 至少要有一個細項', 'add with to needs at least one subtask in subtasks'],
  'board.maxSubtasks': ['一個項目最多 {max} 個細項', 'An item holds at most {max} subtasks'],
  'board.addNeeds': ['add 要帶 item（新項目標題）或 to（既有項目 id）', 'add needs item (a new item title) or to (an existing item id)'],
  'board.maxItems': ['看板最多 {max} 個項目，先 remove 用不到的項目', 'The board holds at most {max} items; remove items you no longer need first'],
  'board.badStatus': ['status 只能是 pending、in_progress、completed', 'status must be pending, in_progress or completed'],
  'board.emptyTitle': ['title 不能是空的', 'title cannot be empty'],
  'board.itemUpdateNeeds': ['update 項目要帶 status 或 title', 'update on an item needs status or title'],
  'board.itemHasSubtasks': [
    '項目 {id} 有細項，狀態由細項決定；請 update 細項',
    'Item {id} has subtasks, so its status follows them; update the subtasks instead',
  ],
  'board.subUpdateNeeds': ['update 細項要帶 status、title 或 agent', 'update on a subtask needs status, title or agent'],
  'board.badOp': ['op 只能是 {ops}', 'op must be one of {ops}'],
  'board.requestContext': [
    'jarvis 任務看板：這個請求已記成項目 {id}，標題會自動摘成一句。這輪有呼叫工具或掛了細項，回覆結束時自動標完成並記下結果（有細項的，等細項全部完成才記結果）；只是回答問題，答完會自動移除。多步工作用 mcp__jarvis__task add 只帶 subtasks，把細項掛到這個項目；摘要不對時，用 update id={id} 帶 title 改。',
    'jarvis task board: this request is recorded as item {id}, and its title will be summarized into one line automatically. If this turn calls tools or adds subtasks, the item is marked done and its result recorded when the reply ends (with subtasks, the result is recorded only once all of them are done); if it only answers a question, it is removed once answered. For multi-step work, use mcp__jarvis__task add with only subtasks to hang them under this item; if the summary is wrong, fix it by calling update id={id} with title.',
  ],

  // ---- the board's instructions in the system prompt ----
  'prompt.head': ['# 任務看板', '# Task board'],
  'prompt.intro': [
    '使用者在 jarvis 面板的「任務」分頁看這個 session 正在做、預計要做、做完的事。jarvis 會把使用者送出的每個請求自動記成一個進行中的項目，回覆結束時自動標完成；只回答、沒有呼叫工具也沒有細項的請求，答完會自動移除。你用 mcp__jarvis__task 補上計畫。',
    'The user watches what this session is doing, has planned and has done in the "Tasks" tab of the jarvis pane. jarvis records every request the user sends as an in-progress item automatically and marks it done when the reply ends; a request that is only answered, with no tool calls and no subtasks, is removed once answered. You fill in the plan with mcp__jarvis__task.',
  ],
  'prompt.plan': [
    '- 多步工作（三步以上，或會派 subagent）開始前，用 add 列出細項：只帶 subtasks 會掛到本輪請求；帶 item 時，本輪請求還沒有細項就直接併入它（標題換成 item），不會多一個項目。',
    '- Before multi-step work (three or more steps, or work that dispatches subagents), list the subtasks with add: subtasks alone hang under the current request; with item, if the current request has no subtasks yet, the plan merges into it (its title becomes item) instead of adding another item.',
  ],
  'prompt.mark': [
    '- 開始做一個細項時標 in_progress，做完立刻標 completed，不要留到最後一起標。',
    '- Mark a subtask in_progress when you start it and completed as soon as it is done; do not leave the marking until the end.',
  ],
  'prompt.title': [
    '- 請求項目的標題由 jarvis 自動摘成一句，回覆結束時記下結果（有細項的請求，等細項全部完成才記）；摘得不對時，用 update 帶 title 改。',
    "- jarvis summarizes each request item's title into one line automatically and records the result when the reply ends (for a request with subtasks, only once all of them are done); if the summary is wrong, fix it with update, passing title.",
  ],
  'prompt.later': [
    '- 之後要做、這輪不做的事：用 add 只帶 item（不帶 subtasks），記成預計項目。',
    '- Work for later, not this turn: add with item only (no subtasks), recorded as a planned item.',
  ],
  'prompt.change': ['- 計畫變了就 add 新細項，或 remove 用不到的。', '- When the plan changes, add new subtasks or remove the ones no longer needed.'],
  'prompt.agent': [
    '- 派 subagent 做某個細項後，用 update 帶 agent（Agent 工具回傳的 agentId）。',
    '- After dispatching a subagent for a subtask, update it with agent (the agentId the Agent tool returned).',
  ],
  'prompt.subagent': [
    '- 你是 subagent 時，只 update 交給你的細項，不新增工作項目。',
    '- When you are a subagent, only update the subtasks handed to you; do not add work items.',
  ],
  'prompt.single': ['- 一問一答不用拆細項。', '- A single question and answer needs no subtasks.'],

  // ---- the board's tool ----
  'tool.intro': [
    '維護本 session 的任務看板（jarvis 面板「任務」分頁）。兩層：工作項目（id 如 "2"）→ 細項（id 如 "2.3"）。',
    'Maintain this session\'s task board (the "Tasks" tab of the jarvis pane). Two levels: work items (ids like "2") → subtasks (ids like "2.3").',
  ],
  'tool.add': [
    'op=add：item 建新項目，可同時帶 subtasks；或 to=既有項目 id，把 subtasks 加進去；不帶 item 和 to、只帶 subtasks 時，掛到本輪請求項目。帶 item 和 subtasks、本輪請求項目還沒有細項時，併入本輪請求項目（標題換成 item）。只帶 item 是預計項目。',
    'op=add: item creates a new item, optionally with subtasks; or to=an existing item id adds subtasks to it; with neither item nor to, subtasks alone hang under the current request item. With item and subtasks, while the current request item has no subtasks yet, they merge into the current request item (its title becomes item). item alone makes a planned item.',
  ],
  'tool.update': [
    'op=update：id 指項目或細項，帶 status（pending／in_progress／completed）、title 或 agent（負責這個細項的 subagent 的 agentId）。有細項的項目狀態由細項推出，把它標 completed 會把細項全部標 completed。',
    'op=update: id names an item or subtask; pass status (pending/in_progress/completed), title, or agent (the agentId of the subagent handling this subtask). An item with subtasks takes its status from them; marking it completed marks all its subtasks completed.',
  ],
  'tool.remove': ['op=remove：刪除 id 指的項目或細項。', 'op=remove: delete the item or subtask that id names.'],
  'tool.list': [
    'op=list：列出未完成的項目（含細項）與已完成項目的數量；帶 all: true 列出整張看板。',
    'op=list: return the unfinished items (with their subtasks) and how many items are completed; pass all: true for the whole board.',
  ],
  'tool.reply': [
    'add／update／remove 成功時只回傳動到的項目（含細項）與一行看板計數，不回整張看板；刪掉的項目回一行「已刪除」。',
    'A successful add, update or remove returns only the items it touched (with their subtasks) and one line of board counts, not the whole board; a removed item gets a "Removed" line.',
  ],
  'tool.all': ['list：true 時列出整張看板，含已完成項目', 'list: true returns the whole board, completed items included'],
  'tool.item': ['add：新工作項目的標題', 'add: title of the new work item'],
  'tool.to': ['add：要加細項的既有項目 id', 'add: id of the existing item to add subtasks to'],
  'tool.subtasks': ['add：細項標題，依執行順序', 'add: subtask titles, in the order they will be done'],
  'tool.id': ['update／remove：項目 id（"2"）或細項 id（"2.3"）', 'update/remove: item id ("2") or subtask id ("2.3")'],
  'tool.title': ['update：新標題', 'update: new title'],
  'tool.agent': ['update：負責這個細項的 subagent 的 agentId', 'update: agentId of the subagent handling this subtask'],

  // ---- the small model's asks ----
  'sum.system': [
    '你替一個工作看板寫一行摘要。只回那一行繁體中文：不加引號、不加句號、不加「標題：」之類的前綴，也不解釋，也不用 → × — – 這類符號或彎引號。',
    'You write a one-line summary for a work board. Reply with only that one line, in English: no quotes, no trailing period, no prefix such as "Title:", no explanation, and no symbols like → × — – or curly quotes.',
  ],
  'sum.result': [
    '用不超過 {max} 個字寫出這個請求的結果或結論，例如「42」「比較後交換的無鎖原子更新」「已合併進 master」。\n\n請求：\n{prompt}{subtasks}\n\n回答：\n{answer}',
    'In at most {max} characters, write the result or conclusion of this request, e.g. "42", "CAS-based atomic update", "merged into master".\n\nRequest:\n{prompt}{subtasks}\n\nAnswer:\n{answer}',
  ],
  'sum.subtasks': ['\n\n細項：\n{list}', '\n\nSubtasks:\n{list}'],
  'cls.system': [
    '你替一個工作看板整理請求。照指示的行數回繁體中文：不加引號、不加句號、不加「標題：」之類的前綴，也不解釋，也不用 → × — – 這類符號或彎引號。',
    'You sort requests for a work board. Reply in English with exactly the number of lines asked for: no quotes, no trailing period, no prefix such as "Title:", no explanation, and no symbols like → × — – or curly quotes.',
  ],
  'cls.noTopics': ['（還沒有）', '(none yet)'],
  'cls.topic': ['{id} {title}（最近的請求：{latest}）', '{id} {title} (latest request: {latest})'],
  'cls.last': ['上一個請求：{title}{topic}\n\n', 'Previous request: {title}{topic}\n\n'],
  'cls.lastTopic': ['（話題 {id}）', ' (topic {id})'],
  'cls.title': [
    '用不超過 {max} 個字寫出這個請求要做什麼，動詞開頭，例如「計算 7*6」「解釋 CAS」「修 jarvis 的高亮」。',
    'In at most {max} characters, write what this request asks for, starting with a verb, e.g. "Compute 7*6", "Explain CAS", "Fix jarvis highlight".',
  ],
  'cls.which': ['再判斷它屬於下面哪個話題。', 'Then decide which of the topics below it belongs to.'],
  'cls.twoLines': ['只回兩行：', 'Reply with only two lines:'],
  'cls.line1': ['第一行：請求標題。', 'Line 1: the request title.'],
  'cls.line2': [
    '第二行：屬於既有話題就回話題編號（只回數字）；都不屬於就回「新 」加上不超過 {max} 個字的話題名稱，例如「新 Jamie 七日簽到累計充值」。',
    'Line 2: if it belongs to an existing topic, the topic number (digits only); if none fits, "New " followed by a topic name of at most {max} characters, e.g. "New Check-in top-ups".',
  ],
  'cls.short': [
    '很短的請求（例如「確認送出」「好」「1」「push」）通常接續前一個請求的話題。',
    'A very short request (e.g. "confirm", "ok", "1", "push") usually continues the previous request\'s topic.',
  ],
  'cls.topics': ['既有話題（最近活動的在前）：\n{topics}', 'Existing topics (most recently active first):\n{topics}'],
  'cls.request': ['{last}請求：\n{prompt}', '{last}Request:\n{prompt}'],

  // ---- lessons from the dispatch ledger ----
  'lesson.line': ['Jarvis 教訓（30 天內 {n} 次）：{key} — {text}', 'Jarvis lesson ({n}× in 30d): {key} — {text}'],
  'lesson.text.tiny': [
    '{type}（{family}）只用了 ≤ 2 次工具就結束；3 次工具內做得完的事自己做。',
    '{type} ({family}) finished with ≤ 2 tool calls; do it yourself when it fits in 3 calls.',
  ],
  'lesson.text.heavy': [
    '{type}（{family}）用了超過 300k token 或 10 分鐘；縮小派工說明，或改派別的 agent。',
    '{type} ({family}) used over 300k tokens or 10 min; narrow the brief or pick another agent.',
  ],
  'lesson.text.redispatch': [
    '{type}（{family}）的任務被重派了一次；第一次派工就寫清楚驗收標準。',
    'a {type} ({family}) task was dispatched again; give the first brief clear acceptance criteria.',
  ],
  'lesson.text.verify-fail': [
    'verifier 判 {type}（{family}）的成果不通過；派工說明要求附上測試與 RED/GREEN 輸出。',
    'a verifier failed {type} ({family}) work; require tests and RED/GREEN output in the brief.',
  ],
  'lesson.text.loop': [
    '{type}（{family}）卡在同一個失敗的工具上打轉；告訴它失敗 2 次就停下回報。',
    '{type} ({family}) looped on one failing tool; tell it to stop and report after 2 failures.',
  ],
  'lesson.text.stuck': [
    '{type}（{family}）5 分鐘沒有動靜；設定時限或把任務拆小。',
    '{type} ({family}) went quiet for 5 min; set a time limit or split the task.',
  ],
  'lesson.text.tool-errors': [
    '{type}（{family}）遇到很多工具錯誤；派工說明給出確切的路徑與命令。',
    '{type} ({family}) hit many tool errors; give exact paths and commands in the brief.',
  ],
  'lesson.text.error-end': [
    '{type}（{family}）以錯誤、拒絕或中止結束；檢查派工說明與權限。',
    '{type} ({family}) ended with an error, refusal or abort; check the brief and permissions.',
  ],
  'lesson.text.corrected': [
    '使用者糾正了 {type} 派工的結果；重述目標，回報前先自己檢查。',
    'the user corrected the result of a {type} dispatch; restate the goal and check it before reporting.',
  ],
  'lesson.apply': [
    'Jarvis：使用者核准了教訓 {key}（{n} 次）：{text} 證據：{evidence}。記憶 #{id}。為它在 {file} 加一條命令式規則（{must} / NEVER），行尾加上 <!-- ev: #{id} -->，顯示 diff，然後呼叫 mcp__jarvis__lesson，op 為 "applied"、key 為 "{key}"、file 為 "<你編輯的檔案>"。如果別的檔案更合適，就改用它並說明原因。',
    'Jarvis: the user approved lesson {key} ({n}×): {text} Evidence: {evidence}. Memory #{id}. Add ONE imperative rule ({must} / NEVER) for it to {file}, ending with <!-- ev: #{id} -->, show the diff, then call mcp__jarvis__lesson with op "applied", key "{key}", file "<the file you edited>". If another file fits better, use it and say why.',
  ],
  'lesson.tool.none': ['沒有候選或已套用的教訓。', 'No candidate or applied lessons.'],
  'lesson.tool.row': ['{key} — {state}，30 天內 {n} 次{measure}', '{key} — {state}, {n}× in 30d{measure}'],
  'lesson.tool.measure': ['，{verdict}（之前 {before}，之後 {after}）', ', {verdict} (before {before}, after {after})'],
  'lesson.tool.applied': ['已記錄：{key} 已套用到 {file}。', 'Recorded: {key} applied to {file}.'],
  'lesson.tool.reverted': ['已記錄：{key} 已撤銷。', 'Recorded: {key} reverted.'],
  'lesson.tool.badOp': ['error: 未知的 op「{op}」，可用 list、applied、reverted。', 'error: unknown op "{op}"; use list, applied or reverted.'],
  'lesson.tool.needKey': ['error: reverted 需要 key。', 'error: reverted needs key.'],
  'lesson.tool.needFile': ['error: applied 需要 key 與 file。', 'error: applied needs key and file.'],
  'lesson.tool.unknown': ['error: 沒有教訓 {key}。', 'error: no lesson {key}.'],
  'lesson.tool.notApproved': ['error: {key} 的狀態是 {state}，不是 approved。', 'error: {key} is {state}, not approved.'],
  'lesson.tool.notRevert': ['error: {key} 沒有待處理的撤銷請求。', 'error: {key} has no pending revert request.'],
  'lesson.tool.intro': [
    'Jarvis 的派工教訓。op "list" 列出候選與已套用的教訓；套用使用者核准的教訓規則後，呼叫 op "applied" 並帶 key 與 file；移除沒幫助的規則後，呼叫 op "reverted" 並帶 key。',
    'Jarvis dispatch lessons. op "list" lists candidate and applied lessons; after adding the rule for a lesson the user approved, call op "applied" with key and file; after removing a rule that is not helping, call op "reverted" with key.',
  ],
  'lesson.tool.key': ['教訓的 key，例如 tiny:Explore:haiku。', 'The lesson key, e.g. tiny:Explore:haiku.'],
  'lesson.tool.file': ['你加入規則的檔案（applied 時必填）。', 'The file you added the rule to (required for applied).'],

  // ---- the Lessons tab ----
  'lessons.health': ['派工健康度（近 14 天）', 'Dispatch health (14 days)'],
  'lessons.list': ['教訓（近 30 天）', 'Lessons (30 days)'],
  'lessons.col.type': ['類型', 'type'],
  'lessons.col.family': ['模型', 'model'],
  'lessons.col.runs': ['次數', 'runs'],
  'lessons.col.median': ['中位數', 'median'],
  'lessons.col.p90': ['p90', 'p90'],
  'lessons.col.tokens': ['token', 'tokens'],
  'lessons.col.flagRate': ['旗標率', 'flag%'],
  'lessons.col.topFlag': ['最常見旗標', 'top flag'],
  'lessons.empty': ['尚未記錄任何派工', 'No dispatches recorded yet'],
  'lessons.ledger': ['帳本：{path}', 'Ledger: {path}'],
  'lessons.none': ['還沒有教訓', 'No lessons yet'],
  'lessons.strikes': ['{n}×', '{n}×'],
  'lessons.approve': ['核准', 'Approve'],
  'lessons.reject': ['拒絕', 'Reject'],
  'lessons.retry': ['重試', 'Retry'],
  'lessons.retryHere': ['在此重試', 'Retry here'],
  'lessons.cancel': ['取消', 'Cancel'],
  'lessons.revert': ['撤銷', 'Revert'],
  'lessons.waiting': ['等待主 agent 修改規則 #{id}', 'waiting for the main agent #{id}'],
  'lessons.requested': ['已核准，已請主 agent 修改規則 #{id}', 'approved, rule edit requested #{id}'],
  'lessons.notRequested': ['已核准，尚未請主 agent 修改規則', 'approved, rule edit not requested'],
  'lessons.otherSession': ['已在另一個 session 核准', 'approved in another session'],
  'lessons.memoryError': ['記憶儲存失敗：{error}', 'memory store failed: {error}'],
  'lessons.measure': ['{before} → {after}，n={n}', '{before} → {after}, n={n}'],
  'lessons.verdict.helping': ['有效', 'helping'],
  'lessons.verdict.not-helping': ['無效', 'not helping'],
  'lessons.verdict.unclear': ['不明', 'unclear'],
  'lessons.verdict.too-early': ['資料不足', 'too early'],
  'lessons.revertRequested': ['已請求撤銷', 'revert requested'],
  'lessons.hidden': ['+{n} 已拒絕／已撤銷', '+{n} rejected / reverted'],
  'lesson.revert': [
    'Jarvis：教訓 {key} 沒有幫助（之前 {before}，之後 {after}）。從 {file} 移除它的規則行（帶有 <!-- ev: #{id} --> 的那一行），顯示 diff，然後呼叫 mcp__jarvis__lesson，op 為 "reverted"、key 為 "{key}"。',
    'Jarvis: lesson {key} is not helping (before {before}, after {after}). Remove its rule line (the one with <!-- ev: #{id} -->) from {file}, show the diff, then call mcp__jarvis__lesson with op "reverted", key "{key}".',
  ],
} as const satisfies Record<string, readonly [string, string]>

export type MsgKey = keyof typeof WORDS

const wordsIn = (at: 0 | 1) => Object.fromEntries(Object.entries(WORDS).map(([key, both]) => [key, both[at]])) as Record<MsgKey, string>
export const DICTIONARIES: Readonly<Record<Locale, Readonly<Record<MsgKey, string>>>> = { 'zh-TW': wordsIn(0), en: wordsIn(1) }

let current: Locale = 'zh-TW'
// what each module rebuilds when the locale changes: its constants made of the dictionary's words
const listeners: (() => void)[] = []

// The locale an environment value picks: `en` is English, anything else (or nothing) zh-TW.
export const localeOf = (value: string | undefined): Locale => (value === 'en' ? 'en' : 'zh-TW')

export const locale = (): Locale => current

export function setLocale(next: Locale): void {
  current = next
  for (const f of listeners) f()
}

// Runs `f` now and again on every locale change; a module keeps its localized constants with it.
export function localized(f: () => void): void {
  listeners.push(f)
  f()
}

// The locale from JARVIS_LANG; zh-TW when the environment cannot be read. The one place it is read.
export async function loadLocale($: Pick<EngineInterface, 'env'>): Promise<Locale> {
  let value: string | undefined
  try {
    value = await $.env.get('JARVIS_LANG')
  } catch {
    // no env: the default
  }
  setLocale(localeOf(value))
  return current
}

// A message in the current locale, each {name} filled from `vars` and each {name|one|other} the
// word for the count in `name` (one when it is 1), in one pass, so a value is never read for
// placeholders of its own; a name `vars` lacks stays as written.
export function t(key: MsgKey, vars?: Readonly<Record<string, string | number>>): string {
  const text = DICTIONARIES[current][key]
  if (vars === undefined) return text
  return text.replace(/\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g, (whole, name: string, one?: string, other?: string) => {
    if (!Object.hasOwn(vars, name)) return whole
    const value = vars[name]
    if (one === undefined || other === undefined) return String(value)
    return Number(value) === 1 ? one : other
  })
}
