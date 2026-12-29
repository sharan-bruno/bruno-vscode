/**
 * Migration of preferences from globalState to VS Code settings
 *
 * The request, certificate, cookie and auto save preferences used to be stored in the globalState
 * key 'preferences' and edited in the Preferences panel. They are now VS Code settings. On the first
 * activation after the change, each one is written to its setting, once.
 */

import * as vscode from 'vscode';
import { get } from 'lodash';
import { PREFERENCES_IN_SETTINGS } from '../store/preferences';

const MIGRATION_KEY = 'bruno-preferences-moved-to-settings';

/**
 * Write every stored preference to its VS Code setting, once, so all of them appear
 * in settings.json. A preference that was never stored gets the setting's default. A setting the
 * user has already set is left alone.
 */
export async function migratePreferencesToSettings(context: vscode.ExtensionContext): Promise<void> {
  if (context.globalState.get<boolean>(MIGRATION_KEY, false)) {
    return;
  }

  const stored = context.globalState.get<Record<string, unknown>>('preferences', {});
  const config = vscode.workspace.getConfiguration();
  let migrated = 0;

  for (const [key, preferencePath] of Object.entries(PREFERENCES_IN_SETTINGS)) {
    const inspected = config.inspect(key);
    if (inspected?.globalValue !== undefined) {
      continue;
    }

    let value = get(stored, preferencePath) ?? inspected?.defaultValue;

    // The checkbox means nothing without a file; leave it off when there was none to migrate. `config`
    // is a snapshot from before this loop, so the file it wrote is read from the stored preferences.
    if (
      key === 'bruno.certificates.useCustomCaCertificate' &&
      !(config.get<string>('bruno.certificates.customCaCertificate', '') || get(stored, 'request.customCaCertificate.filePath'))
    ) {
      value = false;
    }

    try {
      await config.update(key, value, vscode.ConfigurationTarget.Global);
      migrated++;
    } catch (error) {
      console.error(`[Migration] Couldn't move the "${key}" preference to VS Code settings:`, error);
    }
  }

  await context.globalState.update(MIGRATION_KEY, true);

  if (migrated > 0) {
    vscode.window.showInformationMessage(`Bruno: moved ${migrated} preference(s) to VS Code settings.`);
  }
}
