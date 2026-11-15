import { h } from './dom';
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
    'aria-label': 'GitHub token',
  });
  const connect = h('button', { type: 'submit', class: 'btn-primary btn-inline' }, 'Connect and check now');

  const close = () => {
    dialog.close();
    dialog.remove();
  };

  const submit = async (e: Event) => {
    e.preventDefault();
    const token = input.value.trim();
    if (!token) {
      status.textContent = 'Paste the token from GitHub first.';
      input.focus();
      return;
    }
    connect.disabled = true;
    status.classList.remove('bad');
    status.textContent = 'Asking GitHub…';
    try {
      await requestUpdate(repo, token);
      saveToken(token);
      close();
      handlers.onConnected();
    } catch (err) {
      status.classList.add('bad');
      status.textContent = err instanceof LiveError ? err.message : 'Something went wrong. Try again.';
      connect.disabled = false;
    }
  };

  const steps = h(
    'ol',
    { class: 'dialog-steps' },
    h(
      'li',
      null,
      h('a', { href: newTokenUrl(repo), target: '_blank', rel: 'noopener noreferrer' }, 'Open GitHub’s “new token” page'),
      '. The name and the one permission it needs (Actions: Read and write) are already filled in.',
    ),
    h('li', null, 'Under “Repository access”, choose “Only select repositories” and pick ', h('strong', null, name), '. Press “Generate token” and copy it.'),
    h('li', null, 'Paste it here:', h('div', { class: 'dialog-row' }, input, connect)),
  );

  const dialog = h(
    'dialog',
    { class: 'dialog', 'aria-labelledby': 'dialog-title' },
    h(
      'form',
      { method: 'dialog', onsubmit: (e: Event) => void submit(e) },
      h('button', { type: 'button', class: 'icon-btn dialog-close', 'aria-label': 'Close', onclick: close }, '×'),
      h('h2', { id: 'dialog-title' }, 'Current trips whenever you ask'),
      h(
        'p',
        null,
        'This website has no server of its own. A job on GitHub fetches the trips for it, but GitHub only runs that job every few hours, so trips shown here can already be taken.',
      ),
      h(
        'p',
        null,
        'If this is your map, connect it once. After that, the refresh button and every new trip search start the job for you, and the current trips appear about a minute later.',
      ),
      connected
        ? h(
            'div',
            { class: 'dialog-connected' },
            h('p', null, h('strong', null, 'Connected.'), ' This browser can start the update for ', name, '.'),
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
              'Disconnect this browser',
            ),
          )
        : steps,
      status,
      h(
        'p',
        { class: 'muted small' },
        'The token is saved in this browser only and is only ever sent to api.github.com. It can start and stop update jobs in that one repository and nothing else. ',
        h('a', { href: actionsUrl(repo), target: '_blank', rel: 'noopener noreferrer' }, 'See the update job on GitHub'),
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
