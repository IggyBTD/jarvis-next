// What JARVIS may touch in the programs of this computer, as code. Pure. It holds on the agent, whatever the server or the model says.
//   never:  programs where a click or a line of text gives control of the computer, holds secrets or moves money, and JARVIS himself (he must
//           not be able to press his own Allow). Browsers have their own tools with their own guard.
//   ask:    what reaches other people or cannot be taken back: send, pay, delete, install; Enter in a chat; text into Explorer's address line.
//   run:    everything else, once the person has allowed the program for this chat.
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

// programs that hold passwords or money: not even looked into when the person points at them (pointing.js)
const HOLDS = [/^(1password|bitwarden|keepass\w*|lastpass|dashlane|proton ?pass|enpass|nordpass|authy\S*|winauth|exodus|ledger\S*|trezor\S*|electrum|atomic\S*|metamask|bitcoin-qt|metatrader\w*|terminal64|tws|ibkr\S*|tradingview|thinkorswim|binance)$/, 'a program that holds passwords or money'];
const NEVER = [
  [/^(cmd|powershell|powershell_ise|pwsh|windowsterminal|wt|conhost|openconsole|mintty|bash|wsl\w*|ubuntu\w*|alacritty|wezterm\S*|hyper|tabby|putty|kitty|python\w*|node|nu|cmder|conemu\w*|mobaxterm\S*)$/, 'a terminal: a line typed there is a command'],
  [/^(code|code - insiders|vscodium|cursor|windsurf|zed|(idea|pycharm|webstorm|rider|goland|phpstorm|clion|rustrover|rubymine|datagrip|studio)(64)?|devenv|sublime_text|notepad\+\+|claude|opencode\w*|lm studio)$/, 'a program that runs code: coding work goes through the coding agent, which the user starts'],
  [/^(regedit|mmc|taskmgr|msconfig|gpedit|secpol|sechealthui|securityhealth\w*|systemsettings|control|perfmon|resmon|eventvwr|dism\w*|msiexec|consent|credentialuibroker|logonui|lockapp|useraccountcontrolsettings|setup|installer|.*(setup|install|installer|uninst\w*))$/, 'a part of Windows that changes the system or its security'],
  [/^(startmenuexperiencehost|searchhost|searchapp|shellexperiencehost|textinputhost|powertoys\S*|flow\.launcher|everything|autohotkey\w*)$/, 'a launcher that can start anything: open_app starts programs'],
  HOLDS,
  [/^(mstsc|anydesk|teamviewer\w*|rustdesk|parsec\w*|vmware\w*|virtualbox\w*|vmconnect|quickassist)$/, 'a window on another computer'],
  [/^(msedge|chrome|firefox|brave|opera|opera_gx|vivaldi|arc|chromium|librewolf|waterfox|tor|zen|thorium|floorp|iexplore|msedgewebview2)$/, 'a browser: use the browser tools, or ask the user to lend you the tab'],
];
const CHAT = /^(discord\w*|whatsapp\S*|telegram|signal|slack|ms-teams|teams|messenger|outlook|olk|hxoutlook|thunderbird|mailspring|skype|zoom|viber|line|wechat|element|beeper|instagram|imessage\w*|phoneexperiencehost|yourphone)$/;

// The Mac, on top of the lists above and never instead of them. Its helper gives the name of the program's file (the same in every language) and
// its bundle id, which holds when the file is renamed.
const MAC_NEVER = [
  [/^(terminal|iterm2?|ghostty|warp|kitty|alacritty|wezterm|hyper|tabby|rio|python[\d.]*|idle[\d .]*)$/, 'a terminal: a line typed there is a command'],
  [/^(xcode|visual studio code.*|vscodium|cursor|windsurf|zed|nova|bbedit|sublime text|intellij idea.*|pycharm.*|webstorm|rider|clion|android studio|script editor|automator|shortcuts|docker.*|claude|lm studio)$/, 'a program that runs code: coding work goes through the coding agent, which the user starts'],
  [/^(system settings|system preferences|activity monitor|installer|disk utility|migration assistant|console|system information|directory utility|app store|software update|apple configurator.*|securityagent|loginwindow|coreservicesuiagent|usernotificationcenter|universalaccessauthwarn)$/, 'a part of macOS that changes the system or its security'],
  [/^(spotlight|alfred.*|raycast|launchbar|quicksilver|launchpad|mission control|dock|notification cent(er|re)|control cent(er|re)|systemuiserver|hammerspoon|karabiner.*|keyboard maestro.*|bettertouchtool)$/, 'a launcher or a program that can start anything: open_app starts programs'],
  [/^(keychain access|passwords|1password.*|bitwarden|keepassium|macpass|strongbox.*|secrets)$/, 'a program that holds passwords or money'],
  [/^(screen sharing|remote desktop|windows app|microsoft remote desktop|iphone mirroring|vnc viewer|parallels desktop|vmware fusion|virtualbox|utm|jump desktop)$/, 'a window on another computer'],
  [/^(safari.*|google chrome.*|chromium|firefox.*|microsoft edge.*|brave browser.*|opera.*|vivaldi|arc|dia|orion.*|tor browser|librewolf|waterfox|zen( browser)?|duckduckgo|chatgpt atlas|comet)$/, 'a browser: use the browser tools, or ask the user to lend you the tab'],
];
const MAC_BUNDLES = [
  [/^com\.apple\.terminal$|^com\.googlecode\.iterm2|^com\.mitchellh\.ghostty|^dev\.warp\.|^net\.kovidgoyal\.kitty|^org\.alacritty|^com\.github\.wez\./, 0],
  [/^com\.apple\.(dt\.xcode|scripteditor2?|automator|shortcuts)$|^com\.microsoft\.vscode|^com\.todesktop\.230313mzl4w4u92$/, 1],
  [/^com\.apple\.(systempreferences|activitymonitor|installer|diskutility|console|systemprofiler|appstore|securityagent|loginwindow)$/, 2],
  [/^com\.apple\.(spotlight|dock|notificationcenterui|controlcenter|systemuiserver|launchpad\.launcher|exposelauncher)$|^com\.runningwithcrayons\.|^com\.raycast\./, 3],
  [/^com\.apple\.(keychainaccess|passwords)$|^com\.(1password|agilebits)\.|^com\.bitwarden\./, 4],
  [/^com\.apple\.(screensharing|remotedesktop|screencontinuity)$/, 5],
  [/^com\.apple\.safari|^com\.google\.chrome|^org\.mozilla\.firefox|^com\.microsoft\.edgemac|^com\.brave\.browser|^company\.thebrowser\.|^com\.operasoftware\.|^com\.vivaldi\./, 6],
];
const MAC_CHAT = /^(messages|mail|facetime|microsoft outlook|microsoft teams.*|whatsapp.*|telegram desktop|spark.*|airmail.*|mimestream|superhuman|canary mail)$/;

/** Why JARVIS may not use this program, or null. */
export function never({ app, title, bundle, kind }) { // kind: the class of the window, where the helper gives it
  const a = plain(app).replace(/\.exe$/, '');
  if (!a) return 'a program Windows gives no name for';
  if (a === 'applicationframehost') return 'a Store app that Windows does not name now (it may be minimised): open it first';
  if (/^wndclass_desked_gsk$/i.test(kind ?? '') || /^microsoft visual basic/i.test(plain(title))) return 'the macro editor of Office: a line typed there is a program';
  if (/^jarvis/.test(a) || /\bjarvis\b/i.test(title ?? '')) return 'JARVIS himself';
  const win = NEVER.find(([re]) => re.test(a))?.[1];
  if (win || bundle === undefined) return win ?? null;
  const id = plain(bundle);
  if (/^com\.jarvis\./.test(id)) return 'JARVIS himself';
  const at = MAC_BUNDLES.find(([re]) => re.test(id))?.[1];
  return MAC_NEVER.find(([re]) => re.test(a))?.[1] ?? (at === undefined ? null : MAC_NEVER[at][1]);
}

/** Whether what the person points at may not be read at all. A program that cannot be told apart is treated the same. */
export function secret({ app }) {
  const a = plain(app).replace(/\.exe$/, '');
  return !a || a === 'applicationframehost' || HOLDS[0].test(a);
}

// Words on a button that reach other people, cost money or cannot be taken back. Save, Cancel, Add and the like are not here: they stay on this computer.
const DEEDS = new Set(`send submit post publish reply tweet broadcast call pay buy purchase order checkout subscribe unsubscribe donate transfer withdraw deposit bid sell trade
delete remove erase clear wipe format reset discard empty destroy uninstall install update upgrade restart shutdown signout logout deactivate revoke block report leave invite accept approve authorize authorise allow grant confirm agree
enviar envia publicar publica responder llamar pagar paga comprar compra pedir suscribir suscribirse donar transferir retirar vender
run execute enable
ejecutar habilitar executer activer
eliminar elimina borrar borra quitar vaciar formatear restablecer descartar desinstalar instalar instala actualizar reiniciar apagar desactivar revocar bloquear denunciar salir invitar aceptar aprobar autorizar permitir confirmar acepto
envoyer envoie publier repondre appeler payer acheter commander abonner donner transferer retirer vendre supprimer effacer vider formater reinitialiser desinstaller installer redemarrer eteindre deconnexion desactiver revoquer bloquer signaler quitter inviter accepter approuver autoriser permettre confirmer`.split(/\s+/));
const PHRASE = /\b(sign|log) (out|off)\b|\bcerrar sesion\b|\bse deconnecter\b|\bshut down\b|\bmise a jour\b|\bdon.?t save\b|\bno guardar\b|\bne pas enregistrer\b/;
const MAC_DEEDS = new Set(['trash', 'papelera', 'corbeille', 'quit']); // the Mac's words for throwing away, and for leaving with work unsaved
const BUTTON = new Set(['Button', 'SplitButton', 'MenuItem']); // read to the end: "Yes, I want to permanently delete it"
const PRESSABLE = new Set(['Button', 'SplitButton', 'MenuItem', 'Hyperlink', 'Custom', 'Image', 'Pane', 'Group', 'TabItem']);
export function isDeed({ role, name }, mac = false) {
  if (role && !PRESSABLE.has(role)) return false; // a song called "Delete" is only a line in a list
  const words = plain(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean), few = words.length <= 6 || BUTTON.has(role) ? words : words.slice(0, 2);
  return few.some((w) => DEEDS.has(w) || (mac && MAC_DEEDS.has(w))) || PHRASE.test(plain(name).slice(0, 80));
}

const KEY = /^(?:(?:ctrl|shift|alt)\+){0,3}(?:[a-z0-9]|f(?:[1-9]|1[0-2])|enter|tab|esc|escape|backspace|delete|space|up|down|left|right|home|end|pageup|pagedown|insert)$/i;
// The held keys are read as a set, so that no order of them walks around a refusal: Task Manager, the Start menu, other programs, the window menu
export function keyOk(k) {
  const s = String(k).toLowerCase().replace(/\s*\+\s*/g, '+'); if (!KEY.test(s)) return false;
  if (/^alt\+f(8|11)$/.test([...new Set(s.split('+'))].filter((x) => x !== 'shift' && x !== 'ctrl').join('+'))) return false; // the macros of Office and their editor
  const held = s.split('+'), key = held.pop(), esc = key === 'esc' || key === 'escape', ctrl = held.includes('ctrl'), alt = held.includes('alt');
  return !((ctrl && (esc || (key === 'delete' && (alt || held.includes('shift'))))) || (alt && (esc || key === 'tab' || key === 'space')));
}

// The Mac's keys, read as a set, so that no order of the held keys walks around a refusal
const MAC_KEY = /^(?:(?:cmd|ctrl|option|alt|shift)\+){0,3}(?:[a-z0-9]|f(?:[1-9]|1[0-2])|enter|tab|esc|escape|backspace|delete|space|up|down|left|right|home|end|pageup|pagedown|insert)$/;
const macKey = (k) => { const parts = String(k).toLowerCase().replace(/\s*\+\s*/g, '+').split('+'), key = parts.pop(); return { key, held: new Set(parts.map((p) => (p === 'option' ? 'alt' : p))) }; };
export function macKeyOk(k) {
  if (!MAC_KEY.test(String(k).toLowerCase().replace(/\s*\+\s*/g, '+'))) return false;
  const { key, held } = macKey(k), cmd = held.has('cmd'), ctrl = held.has('ctrl');
  if (cmd && ['space', 'tab', 'q', 'esc', 'escape'].includes(key)) return false; // Spotlight, other programs, quit, log out, lock, force quit
  if (ctrl && (['space', 'up', 'down', 'left', 'right'].includes(key) || /^f\d/.test(key))) return false; // other desktops, Mission Control, the menu bar and the Dock
  return !(cmd && held.has('shift') && /^[3-6]$/.test(key)); // pictures of the screen
}

// Keys that only move about, mark, copy or look
const CALM = /^(ctrl\+|shift\+)*(up|down|left|right|home|end|pageup|pagedown|tab)$|^(esc|escape|f5|ctrl\+[acf]|alt\+(up|left|right))$/;
const CHAT_CALM = /^(f[136]|ctrl\+[knt]|alt\+(shift\+)?down)$/; // the search box, a new message, the next chat
const FIELD = new Set(['Edit', 'Document', 'ComboBox', 'Spinner']);
const WRITING = /^([a-z0-9]|shift\+[a-z0-9]|space|backspace|delete|ctrl\+(backspace|delete)|ctrl\+[vxzybiu])$/; // while the cursor is in a field
const UNWRITTEN = new Set(['Button', 'SplitButton', 'MenuItem', 'Hyperlink', 'CheckBox', 'RadioButton', 'TabItem', 'HeaderItem', 'Image']); // not a slider: it takes a number

/**
 * What a step needs: null (it runs), { no: why } (never) or { ask: why } (the person says yes to this one step).
 * item: what it is done to ({ role, name, password }), when it is known. words: whether the model's text may go into this program unasked, which is
 * not so once the chat has read a mail, a file or a page of someone else (server/core/computer-tools.js).
 * files: the window is one to open or save a file (it starts programs and writes over files like Explorer). unsure: it could not be told what has
 * the keyboard. title: of the window.
 */
export function judge({ app, kind, text = '', item = null, words = true, mac = false, files = false, unsure = false, title = '' }) {
  const a = plain(app).replace(/\.exe$/, ''), chat = CHAT.test(a) || (mac && MAC_CHAT.test(a)), explorer = a === 'explorer' || (mac && a === 'finder');
  if (item?.password) return { no: 'that is a password field: the user fills it in' };
  const folder = explorer || files, held = item ?? {};
  if (kind === 'key') {
    if (!(mac ? macKeyOk(text) : keyOk(text))) return { no: `the key ${text} is not one JARVIS presses` };
    const k = text.toLowerCase().replace(/\s/g, ''), last = k.split('+').at(-1);
    if (last === 'enter' && chat) return { ask: 'Enter sends what is written there' };
    if (last === 'enter' && folder) return { ask: 'Enter there can start a program' };
    if (last === 'delete' && (folder || /shift/.test(k))) return { ask: 'it deletes' };
    if (last === 'enter' || last === 'space') {
      if (item && isDeed(item, mac)) return { ask: `it presses "${item.name}"` };
      if (item && BUTTON.has(item.role) && !item.name) return { ask: 'it presses a button that has no name' };
      if (unsure) return { ask: `it cannot be told what ${last === 'enter' ? 'Enter' : 'Space'} presses there` };
    }
    if (!mac) { // in these two kinds of program a key can do anything, so the harmless ones are listed and the rest asks
      if (folder && !(CALM.test(k) || (FIELD.has(held.role) && WRITING.test(k)))) return { ask: 'that key can open, change or delete something there' };
      if (chat && !(CALM.test(k) || CHAT_CALM.test(k) || (FIELD.has(held.role) && WRITING.test(k)))) return { ask: 'that key can send or delete something there' };
    }
    if (mac) {
      const { key, held } = macKey(text), cmd = held.has('cmd');
      if (chat && cmd && held.has('shift') && key === 'd') return { ask: 'it sends what is written there' }; // Mail's Send
      if (['delete', 'backspace'].includes(key) && (explorer || ((cmd || a === 'mail' || a === 'messages') && !['Edit', 'Document'].includes(item?.role)))) return { ask: 'it deletes' };
      if (explorer && cmd && (key === 'o' || key === 'down')) return { ask: 'it can start a program' };
    }
    return null;
  }
  if (kind === 'type') {
    if (item && UNWRITTEN.has(item.role)) return { no: `that is a ${item.role === 'Hyperlink' ? 'link' : 'button or a choice'}, not a field to write in` };
    if (folder) return { ask: files ? 'text there can open a program or write over a file' : 'text there can rename a file or start a program' };
    if (!words) return { ask: 'this chat has read a mail, a file or a page, and its words could end up in this program' };
    if (/\n/.test(text) && chat) return { ask: 'a new line sends what is written there' };
    const page = a === 'excel' || ['Document', 'DataItem'].includes(held.role); // there a new line and a tab are only text, or the next cell
    if (/\n/.test(text) && !page && !FIELD.has(held.role)) return { ask: 'a new line there can press a button' };
    if (/\t/.test(text) && !page) return { ask: 'a tab there moves on to other fields and buttons' };
    if (a === 'excel' && /(^|[\n\t])\s*[=+@-].*(\||\b(webservice|hyperlink|rtd|call|register(\.id)?|exec|image)\s*\()/i.test(text)) return { ask: 'that formula can start a program or reach the internet' };
    return null;
  }
  if (kind === 'scroll') return null;
  if (item && !mac && /^(visual basic|macros?|view macros|ver macros|afficher les macros)$/.test(plain(item.name))) return { no: 'macros are programs, and JARVIS does not write or run them' };
  if (item && isDeed(item, mac)) return { ask: 'it may reach other people, cost money or not be undone' };
  if (item && BUTTON.has(item.role) && /^(yes|si|oui|replace|reemplazar|remplacer|overwrite)$/.test(plain(item.name)) && /\b(confirm|replace|overwrite|reemplaz|sobrescrib|remplac)/.test(plain(title))) return { ask: 'it may write over a file' };
  if (item && BUTTON.has(item.role) && !item.name) return { ask: 'the button has no name, so it cannot be told what it does' };
  if (!mac && folder && (item?.role === 'MenuItem' || (BUTTON.has(item?.role) && files === false && /^(open|abrir|ouvrir|edit|editar|modifier|extract|extraer|extraire|mount|montar|monter)\b/.test(plain(item.name))))) return { ask: 'that can start a program or change files there' };
  if (mac && explorer && item?.role === 'MenuItem' && /^(open|abrir|ouvrir)\b/.test(plain(item.name))) return { ask: 'opening it there can start a program' };
  if (kind === 'double' && explorer) return { ask: 'a double click there can start a program' };
  if (!item) return { ask: 'it cannot be told what lies at that place' };
  return null;
}
