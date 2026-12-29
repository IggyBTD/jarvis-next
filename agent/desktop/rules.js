// What JARVIS may touch in the programs of this computer, as code. Pure. It holds on the agent, whatever the server or the model says.
//   never:  programs where a click or a line of text gives control of the computer, holds secrets or moves money, and JARVIS himself (he must
//           not be able to press his own Allow). Browsers have their own tools with their own guard.
//   ask:    what reaches other people or cannot be taken back: send, pay, delete, install; Enter in a chat; text into Explorer's address line.
//   run:    everything else, once the person has allowed the program for this chat.
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

// programs that hold passwords or money: not even looked into when the person points at them (pointing.js)
const HOLDS = [/^(1password|bitwarden|keepass\w*|lastpass|dashlane|proton ?pass|enpass|nordpass|authy\S*|winauth|exodus|ledger\S*|trezor\S*|electrum|atomic\S*|metamask|bitcoin-qt|metatrader\w*|terminal64|tws|ibkr\S*|tradingview|thinkorswim|binance)$/, 'a program that holds passwords or money'];
const NEVER = [
  [/^(cmd|powershell|powershell_ise|pwsh|windowsterminal|wt|conhost|openconsole|mintty|bash|wsl\w*|ubuntu\w*|alacritty|wezterm\S*|hyper|tabby|putty|kitty|python\w*|node)$/, 'a terminal: a line typed there is a command'],
  [/^(code|code - insiders|cursor|windsurf|zed|idea64|pycharm64|webstorm64|rider64|devenv|sublime_text|claude|opencode\w*|lm studio)$/, 'a program that runs code: coding work goes through the coding agent, which the user starts'],
  [/^(regedit|mmc|taskmgr|msconfig|gpedit|secpol|sechealthui|securityhealth\w*|systemsettings|control|perfmon|resmon|eventvwr|dism\w*|msiexec|consent|credentialuibroker|logonui|lockapp|useraccountcontrolsettings|setup|installer|.*(setup|install|installer|uninst\w*))$/, 'a part of Windows that changes the system or its security'],
  [/^(startmenuexperiencehost|searchhost|searchapp|shellexperiencehost|textinputhost|powertoys\S*|flow\.launcher|everything|autohotkey\w*)$/, 'a launcher that can start anything: open_app starts programs'],
  HOLDS,
  [/^(mstsc|anydesk|teamviewer\w*|rustdesk|parsec\w*|vmware\w*|virtualbox\w*|vmconnect|quickassist)$/, 'a window on another computer'],
  [/^(msedge|chrome|firefox|brave|opera|opera_gx|vivaldi|arc|chromium|librewolf|waterfox|tor|zen|iexplore|msedgewebview2)$/, 'a browser: use the browser tools, or ask the user to lend you the tab'],
];
const CHAT = /^(discord\w*|whatsapp\S*|telegram|signal|slack|ms-teams|teams|messenger|outlook|olk|hxoutlook|thunderbird|mailspring|skype|zoom|viber|line|wechat|element|beeper|instagram|imessage\w*)$/;

/** Why JARVIS may not use this program, or null. */
export function never({ app, title }) {
  const a = plain(app).replace(/\.exe$/, '');
  if (!a) return 'a program Windows gives no name for';
  if (/^jarvis/.test(a) || /\bjarvis\b/i.test(title ?? '')) return 'JARVIS himself';
  return NEVER.find(([re]) => re.test(a))?.[1] ?? null;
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
eliminar elimina borrar borra quitar vaciar formatear restablecer descartar desinstalar instalar instala actualizar reiniciar apagar desactivar revocar bloquear denunciar salir invitar aceptar aprobar autorizar permitir confirmar acepto
envoyer envoie publier repondre appeler payer acheter commander abonner donner transferer retirer vendre supprimer effacer vider formater reinitialiser desinstaller installer redemarrer eteindre deconnexion desactiver revoquer bloquer signaler quitter inviter accepter approuver autoriser permettre confirmer`.split(/\s+/));
const PHRASE = /\b(sign|log) (out|off)\b|\bcerrar sesion\b|\bse deconnecter\b|\bshut down\b|\bmise a jour\b|\bdon.?t save\b|\bno guardar\b|\bne pas enregistrer\b/;
const PRESSABLE = new Set(['Button', 'SplitButton', 'MenuItem', 'Hyperlink', 'Custom', 'Image', 'Pane', 'Group', 'TabItem']);
export function isDeed({ role, name }) {
  if (role && !PRESSABLE.has(role)) return false; // a song called "Delete" is only a line in a list
  const words = plain(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean), few = words.length <= 6 ? words : words.slice(0, 2);
  return few.some((w) => DEEDS.has(w)) || PHRASE.test(plain(name).slice(0, 80));
}

const KEY = /^(?:(?:ctrl|shift|alt)\+){0,3}(?:[a-z0-9]|f(?:[1-9]|1[0-2])|enter|tab|esc|escape|backspace|delete|space|up|down|left|right|home|end|pageup|pagedown|insert)$/i;
// The held keys are read as a set, so that no order of them walks around a refusal: Task Manager, the Start menu, other programs, the window menu
export function keyOk(k) {
  const s = String(k).toLowerCase().replace(/\s*\+\s*/g, '+'); if (!KEY.test(s)) return false;
  const held = s.split('+'), key = held.pop(), esc = key === 'esc' || key === 'escape', ctrl = held.includes('ctrl'), alt = held.includes('alt');
  return !((ctrl && (esc || (key === 'delete' && (alt || held.includes('shift'))))) || (alt && (esc || key === 'tab' || key === 'space')));
}

/**
 * What a step needs: null (it runs), { no: why } (never) or { ask: why } (the person says yes to this one step).
 * item: what it is done to ({ role, name, password }), when it is known. words: whether the model's text may go into this program unasked, which is
 * not so once the chat has read a mail, a file or a page of someone else (server/core/computer-tools.js).
 */
export function judge({ app, kind, text = '', item = null, words = true }) {
  const a = plain(app).replace(/\.exe$/, ''), chat = CHAT.test(a), explorer = a === 'explorer';
  if (item?.password) return { no: 'that is a password field: the user fills it in' };
  if (kind === 'key') {
    if (!keyOk(text)) return { no: `the key ${text} is not one JARVIS presses` };
    const k = text.toLowerCase().replace(/\s/g, ''), last = k.split('+').at(-1);
    if (last === 'enter' && chat) return { ask: 'Enter sends what is written there' };
    if (last === 'enter' && explorer) return { ask: 'Enter there can start a program' };
    if (last === 'delete' && (explorer || /shift/.test(k))) return { ask: 'it deletes' };
    if (last === 'enter' && item && isDeed(item)) return { ask: `it presses "${item.name}"` };
    return null;
  }
  if (kind === 'type') {
    if (explorer) return { ask: 'text there can rename a file or start a program' };
    if (!words) return { ask: 'this chat has read a mail, a file or a page, and its words could end up in this program' };
    if (/\n/.test(text) && chat) return { ask: 'a new line sends what is written there' };
    return null;
  }
  if (kind === 'scroll') return null;
  if (item && isDeed(item)) return { ask: 'it may reach other people, cost money or not be undone' };
  if (kind === 'double' && explorer) return { ask: 'a double click there can start a program' };
  if (!item && chat) return { ask: 'it cannot be told what lies at that place' };
  return null;
}
