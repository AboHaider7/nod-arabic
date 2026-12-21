import { createRoot } from 'react-dom/client';
import { useEffect } from 'react';
import '../src/web/styles.css';
import '../src/web/theme.css';
import '../src/web/tones.css';
import '../src/web/components/dialog.css';
import '../src/web/components/account-settings.css';
import '../src/web/components/models.css';
import '../src/web/components/voice-settings.css';
import '../src/web/components/tooltip.css';
import '../src/web/components/tabs.css';
import '../src/web/components/controls.css';
import '../src/web/pages/secondary-pages.css';
import '../src/web/pages/usage.css';
import '../src/web/pages/settings.ts';
import '../nod-overlay/web/rtl.css';
import '../nod-overlay/web/translation/apply';
if (new URLSearchParams(location.search).get('dir') === 'ltr') { document.documentElement.dir = 'ltr'; document.documentElement.lang = 'en'; }
import { SettingsNav } from '../src/web/components/settings-nav';
import { BrowserNotificationSettings } from '../src/web/components/browser-notifications';
import { QuietHours } from '../src/web/components/settings-preferences';
import { ModelSettings } from '../src/web/components/models';
import { VaultItemForm } from '../src/web/components/vault-item-form';
import { VoiceSettings } from '../src/web/components/voice-settings';

window.addEventListener('error', (e) => console.log('STACK:' + String(e.error?.stack ?? e.message).replace(/\n/g, ' | ')));

const params = new URLSearchParams(location.search);
const only = params.get('only') ?? 'notifications';
const dir = params.get('dir');
if (dir === 'ltr') { document.documentElement.dir = 'ltr'; document.documentElement.lang = 'en'; }

function OpenVoice() {
  useEffect(() => {
    if (!new URLSearchParams(location.search).get('open')) return;
    const t = setInterval(() => {
      const trigger = document.querySelector<HTMLButtonElement>('.voice-picker-trigger');
      if (trigger) { trigger.click(); clearInterval(t); }
    }, 150);
    setTimeout(() => clearInterval(t), 4000);
  }, []);
  return null;
}

function Page() {
  return (
    <div className="account-settings settings-dialog" style={{ position: 'static', height: '100vh' }}>
      <OpenVoice />
      <SettingsNav active={only} onSection={() => {}} />
      <div className="settings-main">
        <div className="settings-scroll">
          <div className="account-settings-body">
            {only === 'notifications' && (
              <section className="settings-category">
                <h2>Notifications</h2>
                <BrowserNotificationSettings ownerId="u1" />
                <QuietHours />
              </section>
            )}
            {only === 'voice' && (
              <section className="settings-category">
                <h2>Voice & audio</h2>
                <VoiceSettings onBusyChange={() => {}} />
              </section>
            )}
            {only === 'vault' && (
              <section className="settings-category">
                <h2>Vault</h2>
                <div className="vault-inset vault-add-form">
                  <h3>New login</h3>
                  <VaultItemForm kind="login" onSaved={() => {}} onCancel={() => {}} />
                </div>
                <div className="vault-inset vault-add-form" style={{ marginTop: 32 }}>
                  <h3>New card</h3>
                  <VaultItemForm kind="card" onSaved={() => {}} onCancel={() => {}} />
                </div>
              </section>
            )}
            {only === 'models' && (
              <section className="settings-category">
                <h2>Models</h2>
                <ModelSettings />
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
