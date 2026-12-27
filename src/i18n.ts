import { env } from 'orca'

/** Traditional Chinese by English text. The worker's messages are here too; it has no locale. */
const zh: Record<string, string> = {
  'Trello Cards': 'Trello 卡片',
  Refresh: '重新整理',
  'Disconnect {name}': '中斷 {name} 的連線',
  'Try again': '再試一次',
  'No secure storage': '沒有安全的儲存空間',
  "Orca cannot reach this computer's key store, so the panel will not save a Trello token. On Linux, install or unlock GNOME Keyring or KWallet, then restart Orca.":
    'Orca 無法使用這台電腦的金鑰儲存功能，因此不會儲存 Trello token。Linux 請先安裝或解鎖 GNOME Keyring 或 KWallet，再重新啟動 Orca。',
  'Connect your Trello account': '連接你的 Trello 帳號',
  '1. Allow access in your browser, then copy the token Trello shows.':
    '1. 在瀏覽器允許存取，再複製 Trello 顯示的 token。',
  'Open Trello': '開啟 Trello',
  '2. Paste the token here.': '2. 把 token 貼在這裡。',
  'Trello token': 'Trello token',
  Connect: '連接',
  'Trello calls this app “Card Panel for Orca”. The token can read and change your boards and ends after 30 days; Disconnect revokes it sooner. It is stored encrypted on this computer and sent only to Trello. Unofficial plugin, not affiliated with Trello or Atlassian.':
    'Trello 會把這個應用程式顯示為「Card Panel for Orca」。token 可以讀取和修改你的看板，30 天後到期；按「中斷連線」會提早撤銷。它會加密存在這台電腦，只傳給 Trello。本外掛為非官方作品，與 Trello、Atlassian 無關。',
  'No open boards': '沒有開啟中的看板',
  'Create a board in Trello, then refresh.': '請先在 Trello 建立看板，再重新整理。',
  Board: '看板',
  'Search cards': '搜尋卡片',
  'Only my cards': '只看我的卡片',
  'This board is large. Only the first {count} cards are shown.':
    '這個看板很大，只顯示前 {count} 張卡片。',
  'No cards': '沒有卡片',
  'Due {date}': '{date} 到期',
  'Done, was due {date}': '已完成，原訂 {date}',
  'New card': '新增卡片',
  'Add to list': '加入列表',
  Title: '標題',
  Description: '說明',
  'Add card': '新增',
  'Card added.': '卡片已新增。',
  'Back to board': '回到看板',
  'Open in Trello': '在 Trello 開啟',
  List: '列表',
  Members: '成員',
  'No description': '沒有說明',
  'What the agent gets': 'agent 會收到的內容',
  'Unlink workspace': '解除工作區對應',
  'Unlinking workspace': '正在解除對應',
  'Unlink the workspace to start over in a new one. Unlinking deletes nothing and does not stop its agent.':
    '解除對應後，就能在新的工作區重新開始。這不會刪除任何東西，也不會停止正在跑的 agent。',
  'The panel closed, so no agent was started.': '面板已關閉，因此沒有啟動 agent。',
  'Card content': '卡片內容',
  Checklist: '待辦清單',
  'No checklist': '沒有待辦清單',
  'No comments': '沒有留言',
  'No attachments': '沒有附件',
  Attachments: '附件',
  Comments: '留言',
  'Someone': '某位成員',
  'Older comments are in Trello.': '更早的留言請到 Trello 查看。',
  'Start an agent': '交給 agent',
  'Creates a workspace and sends the card text to the agent.':
    '建立工作區，並把卡片內容交給 agent。',
  'Add a Git project to Orca to start an agent from this card, then refresh.':
    '請先在 Orca 加入 Git 專案，才能從卡片啟動 agent，再重新整理。',
  Project: '專案',
  'Start from branch': '起始 branch',
  'Project default': '專案預設值',
  Agent: 'Agent',
  'Start agent': '開始工作',
  'Open workspace': '開啟工作區',
  'This card has a workspace.': '這張卡片已有工作區。',
  Loading: '載入中',
  Connecting: '連接中',
  Disconnecting: '中斷連線中',
  Refreshing: '重新整理中',
  'Loading board': '載入看板中',
  'Loading card': '載入卡片中',
  'Moving card': '移動卡片中',
  'Moved to the bottom of “{list}”.': '已移到「{list}」的最底部。',
  'Undo move': '復原',
  'The card is back where it was.': '卡片已回到原來的位置。',
  'The card has been moved again since, so it was left where it is.':
    '卡片之後又被移動過，因此維持在現在的位置。',
  'Adding card': '新增卡片中',
  'Creating workspace': '建立工作區中',
  'Opening workspace': '開啟工作區中',
  'Something went wrong.': '發生錯誤。',
  'Disconnected from Trello.': '已中斷 Trello 連線。',
  'Token removed from this computer, but Trello could not be told. In your Trello account settings, revoke “Card Panel for Orca”, connected on {date}.':
    'token 已從這台電腦刪除，但無法通知 Trello。請到 Trello 帳號設定，撤銷 {date} 連接的「Card Panel for Orca」。',
  'Token removed from this computer, but Trello could not be told. In your Trello account settings, revoke “Card Panel for Orca”.':
    'token 已從這台電腦刪除，但無法通知 Trello。請到 Trello 帳號設定撤銷「Card Panel for Orca」。',
  'Your Trello connection ends by {date}. To renew it, disconnect, then connect again.':
    'Trello 連線最晚在 {date} 到期。要續用請先中斷連線，再重新連接。',
  'This card already has a workspace.': '這張卡片已經有工作區了。',
  'No answer from Trello. Refresh to see if the card was added before you try again.':
    'Trello 沒有回應。請先重新整理，確認卡片有沒有新增，再決定是否重試。',
  'The card may have been added, but this board is too large to show every card. Look in Trello before you try again.':
    '卡片可能已經新增，但這個看板太大，這裡無法顯示所有卡片。請先到 Trello 查看，再決定是否重試。',
  'This card changed after you opened it. Read it again, then start.':
    '你打開卡片後，內容有變動。請重新看過再開始。',
  'Trello was disconnected, so no agent was started.': 'Trello 已中斷連線，因此沒有啟動 agent。',
  'The workspace is ready, but the agent did not start.': '工作區已建立，但 agent 沒有啟動。',
  'The workspace is ready, but its agent has not started. Try again, or choose another agent.':
    '工作區已建立，但 agent 還沒啟動。請再試一次，或換一個 agent。',
  "A workspace may have been created. Look in Orca's sidebar before you start again.":
    '工作區可能已經建立。重新開始前，請先查看 Orca 側欄。',
  'This is taking long, and the workspace may still be on its way. Refresh in a moment.':
    '花的時間比較久，工作區可能還在建立。請稍後重新整理。',
  'Orca has more projects than are listed here.': 'Orca 還有其他專案沒有列在這裡。',
  'Trello answered with an error.': 'Trello 回傳錯誤。',
  'Choose an agent.': '請選擇 agent。',
  'The workspace is gone. Choose a project to start again.': '工作區已經不在了。請選擇專案，再重新開始。',
  'Starting agent': '正在啟動 agent',
  'No lists on this board': '這個看板沒有列表',
  'Add a list in Trello, then refresh.': '請先在 Trello 新增列表，再重新整理。',
  'Disconnect from Trello? The token is deleted and revoked, so you need a new one to connect again.':
    '要中斷 Trello 連線嗎？token 會被刪除並撤銷，之後要重新取得才能再連線。',
  Disconnect: '中斷連線',
  Cancel: '取消',
  Close: '關閉',
  Closing: '關閉中',
  'Some items are left out. See the whole card in Trello.':
    '內容太多，有些項目沒有顯示。完整內容請到 Trello 查看。',
  'Files open in your browser, where you may need to sign in to Trello.':
    '檔案會在瀏覽器開啟，可能需要先登入 Trello。',
  'Agent started in a chat.': 'agent 已在對話中啟動。',
  'Agent started in a terminal.': 'agent 已在終端機啟動。',
  'A chat could not be opened here, so the agent started in a terminal.':
    '這裡無法開啟對話，因此 agent 改在終端機啟動。',
  'Chat has not been tried on Orca {version}, so the agent will open in a terminal.':
    '對話模式還沒在 Orca {version} 驗證過，因此 agent 會在終端機啟動。',
  'This Orca does not tell its version, so the agent will open in a terminal.':
    '無法得知 Orca 的版本，因此 agent 會在終端機啟動。',
  'Orca answered in a way this plugin does not know, perhaps since an update. The agent may be running: open the workspace to check. For other cards, choose Terminal until the plugin is updated.':
    'Orca 的回應格式和這個外掛認得的不同，可能是 Orca 改版了。agent 也許已在執行：請先開啟工作區查看。外掛更新前，其他卡片請選終端機。',
  'Comment on the card when the agent starts': 'agent 開始時，在卡片上留言',
  'Card moved.': '卡片已移動。',
  'That position is not valid.': '這個位置無效。',
  'Everyone on the board sees the agent, the branch and the time.':
    '看板上所有人都會看到 agent 名稱、branch 和時間。',
  'The comment may be missing. Look at the card in Trello.': '留言可能沒有加上，請到 Trello 查看卡片。',
  'Report the work to Trello': '把結果回報到 Trello',
  'Adds a comment that everyone on the board sees: the branch, and this link if you give one. Leave out any password in it, and what follows “?” or “#”.':
    '新增一則看板上所有人都看得到的留言，內容是 branch，以及你填的連結。連結請刪掉密碼，以及「?」或「#」後面的部分。',
  'A report on this card is already being sent. Refresh in a moment to see it.':
    '這張卡片正在送出另一份回報，請稍後重新整理查看。',
  'Pull request link': 'Pull request 連結',
  Optional: '選填',
  'Then move the card to': '接著把卡片移到',
  'Leave it where it is': '留在原本的列表',
  'Add comment': '新增留言',
  Commenting: '留言中',
  'Comment added.': '留言已新增。',
  'That is not a web address, or it says more than where the page is. Leave out any password, and what follows “?” or “#”.':
    '這不是有效的網址，或網址裡有多餘的內容。請刪掉密碼，以及「?」或「#」後面的部分。',
  'The comment was added, but the card may not have moved.': '留言已新增，但卡片可能沒有移動。',
  'No answer from Trello. Refresh to see if the card was moved before you try again.':
    'Trello 沒有回應。請先重新整理，確認卡片有沒有移動，再決定是否重試。',
  'This card has another workspace by now, or none. Refresh to see it.':
    '這張卡片的工作區已經更換或解除連結。請重新整理後再看。',
  'An earlier connection was replaced, but Trello could not be told. In your Trello account settings, revoke the older “Card Panel for Orca”.':
    '先前的連線已被取代，但無法通知 Trello。請到 Trello 帳號設定撤銷較舊的「Card Panel for Orca」。',
  'Another Trello account is connected by now. Refresh to see it.':
    '現在連接的是另一個 Trello 帳號。請重新整理後再看。',
  'This card has moved to another board.': '這張卡片已移到另一個看板。',
  "An earlier start may have created a workspace. Look in Orca's sidebar before you start again.":
    '先前那次啟動可能已建立工作區。再次啟動前，請先查看 Orca 的側邊欄。',
  'I looked: no agent works on this card': '我看過了：沒有 agent 在處理這張卡片',
  'This card is long, so the agent gets only its first part. See below where it is cut.':
    '這張卡片很長，agent 只會拿到前面的部分。截斷的位置請看下方內容。',
  "No answer from Trello. Refresh, then look at the card's comments before you try again.":
    'Trello 沒有回應。請先重新整理並查看卡片的留言，再決定是否重試。',
  'Open in': '開啟方式',
  Chat: '對話',
  Terminal: '終端機',
  'Orca could not confirm that the agent started. Open the workspace to check.':
    'Orca 無法確認 agent 是否已啟動。請先開啟工作區查看。',
  'The agent started, but may not have received the card. Open the workspace to check.':
    'agent 已啟動，但可能沒有收到卡片內容。請開啟工作區查看。',
  'A workspace with this name is being created. Try again in a moment.': '同名的工作區正在建立，請稍後再試。',
  'An agent is being started on this card. Try again in a moment.': '這張卡片正在啟動 agent，請稍後再試。',
  'Orca gave no clear answer.': 'Orca 沒有明確回應。',
  'A branch or agent name cannot start with a dash.': 'branch 或 agent 名稱不能以「-」開頭。',
  'That does not look like a Trello token. Copy the whole token.':
    '這看起來不是 Trello token，請複製完整的 token。',
  'Could not reach Trello. Check your connection and try again.':
    '無法連上 Trello，請檢查網路後再試一次。',
  'Trello no longer accepts this connection. Connect again.':
    'Trello 已不接受這個連線，請重新連接。',
  'Your Trello account is not allowed to do that.': '你的 Trello 帳號沒有這項權限。',
  'Trello could not find that. It may have been deleted.': 'Trello 找不到這個項目，可能已被刪除。',
  'Trello is limiting requests. Try again in a few seconds.':
    'Trello 暫時限制請求次數，請過幾秒再試。',
  'Connect your Trello account first.': '請先連接 Trello 帳號。',
  'A workspace for this card is already being created.': '這張卡片的工作區正在建立中。'
}

/** Orca's language is Traditional Chinese (`zh-TW`, `zh-Hant`, `zh-HK`), not Simplified. */
const traditional = () => /^zh-(tw|hk|mo|hant)/i.test(env.locale)

export const dateText = (at: number) =>
  new Date(at).toLocaleDateString(env.locale, { year: 'numeric', month: 'short', day: 'numeric' })

export function t(text: string, values: Record<string, string | number> = {}): string {
  const found = (traditional() && zh[text]) || text
  return found.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole))
}
