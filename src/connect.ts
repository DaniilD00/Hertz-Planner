import { h } from './dom';
import { tr } from './i18n';
import { LiveError, actionsUrl, clearToken, getToken, newTokenUrl, repoLabel, requestUpdate, saveToken, type Repo } from './live';

export interface ConnectHandlers {
  /** the token works and the first update has been started */
  onConnected(): void;
  onDisconnected(): void;
}

/**
 * The "current trips on demand" dialog of the GitHub Pages version: explains why the website needs it, walks through
 * making a token, and checks the token by starting an update with it.
 */
export function openConnectDialog(repo: Repo, handlers: ConnectHandlers) {
  document.querySelector('dialog.dialog')?.remove();
  const name = repoLabel(repo);
  const connected = !!getToken();
  const status = h('p', { class: 'dialog-status', role: 'status' });
  const input = h('input', {
    type: 'password',
    id: 'gh-token',
    placeholder: 'github_pat_…',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': tr('GitHub token', 'GitHub-token'),
  });
  const connect = h('button', { type: 'submit', class: 'btn-primary btn-inline' }, tr('Connect and check now', 'Anslut och kontrollera nu'));

  const close = () => {
    dialog.close();
    dialog.remove();
  };

  const submit = async (e: Event) => {
    e.preventDefault();
    const token = input.value.trim();
    if (!token) {
      status.textContent = tr('Paste the token from GitHub first.', 'Klistra in token från GitHub först.');
      input.focus();
      return;
    }
    connect.disabled = true;
    status.classList.remove('bad');
    status.textContent = tr('Asking GitHub…', 'Frågar GitHub…');
    try {
      await requestUpdate(repo, token);
      saveToken(token);
      close();
      handlers.onConnected();
    } catch (err) {
      status.classList.add('bad');
      status.textContent = err instanceof LiveError ? err.message : tr('Something went wrong. Try again.', 'Något gick fel. Försök igen.');
      connect.disabled = false;
    }
  };

  const steps = h(
    'ol',
    { class: 'dialog-steps' },
    h(
      'li',
      null,
      h('a', { href: newTokenUrl(repo), target: '_blank', rel: 'noopener noreferrer' }, tr('Open GitHub’s “new token” page', 'Öppna GitHubs sida för ny token')),
      tr(
        '. The name and the one permission it needs (Actions: Read and write) are already filled in.',
        '. Namnet och den enda behörighet som behövs (Actions: Read and write) är redan ifyllda.',
      ),
    ),
    h(
      'li',
      null,
      tr('Under “Repository access”, choose “Only select repositories” and pick ', 'Under ”Repository access” väljer du ”Only select repositories” och sedan '),
      h('strong', null, name),
      tr('. Press “Generate token” and copy it.', '. Tryck på ”Generate token” och kopiera den.'),
    ),
    h('li', null, tr('Paste it here:', 'Klistra in den här:'), h('div', { class: 'dialog-row' }, input, connect)),
  );

  const dialog = h(
    'dialog',
    { class: 'dialog', 'aria-labelledby': 'dialog-title' },
    h(
      'form',
      { method: 'dialog', onsubmit: (e: Event) => void submit(e) },
      h('button', { type: 'button', class: 'icon-btn dialog-close', 'aria-label': tr('Close', 'Stäng'), onclick: close }, '×'),
      h('h2', { id: 'dialog-title' }, tr('Current trips whenever you ask', 'Aktuella resor när du vill')),
      h(
        'p',
        null,
        tr(
          'This website has no server of its own. A job on GitHub fetches the trips for it, but GitHub only runs that job every few hours, so trips shown here can already be taken.',
          'Den här webbplatsen har ingen egen server. Ett jobb på GitHub hämtar resorna åt den, men GitHub kör jobbet bara med några timmars mellanrum, så resor som visas här kan redan vara tagna.',
        ),
      ),
      h(
        'p',
        null,
        tr(
          'If this is your map, connect it once. After that, the refresh button and every new trip search start the job for you, and the current trips appear about a minute later.',
          'Om det här är din karta kan du ansluta den en gång. Därefter startar uppdateringsknappen och varje ny resesökning jobbet åt dig, och de aktuella resorna visas ungefär en minut senare.',
        ),
      ),
      connected
        ? h(
            'div',
            { class: 'dialog-connected' },
            h('p', null, h('strong', null, tr('Connected.', 'Ansluten.')), tr(' This browser can start the update for ', ' Den här webbläsaren kan starta uppdateringen för '), name, '.'),
            h(
              'button',
              {
                type: 'button',
                class: 'btn-ghost',
                onclick: () => {
                  clearToken();
                  close();
                  handlers.onDisconnected();
                },
              },
              tr('Disconnect this browser', 'Koppla från den här webbläsaren'),
            ),
          )
        : steps,
      status,
      h(
        'p',
        { class: 'muted small' },
        tr(
          'The token is saved in this browser only and is only ever sent to api.github.com. It can start and stop update jobs in that one repository and nothing else. ',
          'Token sparas bara i den här webbläsaren och skickas bara till api.github.com. Den kan starta och stoppa uppdateringsjobb i just det repot och inget annat. ',
        ),
        h('a', { href: actionsUrl(repo), target: '_blank', rel: 'noopener noreferrer' }, tr('See the update job on GitHub', 'Visa uppdateringsjobbet på GitHub')),
        '.',
      ),
    ),
  );
  dialog.addEventListener('cancel', () => dialog.remove()); // Esc
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close(); // a click on the backdrop
  });
  document.body.append(dialog);
  dialog.showModal();
  if (!connected) input.focus();
}
