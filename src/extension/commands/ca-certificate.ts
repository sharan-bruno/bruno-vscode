import * as vscode from 'vscode';
import { X509Certificate } from 'crypto';

const ENABLED_KEY = 'bruno.certificates.useCustomCaCertificate';
const PATH_KEY = 'bruno.certificates.customCaCertificate';

const RECENT_KEY = 'bruno.recentCaCertificates';
const RECENT_LIMIT = 5;

type CertificatePick = vscode.QuickPickItem & { action: 'browse' | 'remove' | 'use'; fsPath?: string };

function describeFile(fsPath: string): string {
  return vscode.workspace.asRelativePath(vscode.Uri.file(fsPath));
}

async function browseForCertificate(): Promise<string | undefined> {
  const currentPath = vscode.workspace.getConfiguration().get<string>(PATH_KEY, '');
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    ...(currentPath ? { defaultUri: vscode.Uri.file(currentPath) } : {}),
    filters: { Certificates: ['pem', 'crt', 'cer'], 'All files': ['*'] },
    title: 'Select CA Certificate File'
  });

  return picked?.[0]?.fsPath;
}

/**
 * A quick pick of the ways to choose a certificate: browse, a recent one, one in the workspace, or
 * remove the current one. Resolves to the chosen file, null to remove, undefined when dismissed.
 */
async function pickCertificate(context: vscode.ExtensionContext): Promise<string | null | undefined> {
  const currentPath = vscode.workspace.getConfiguration().get<string>(PATH_KEY, '');
  const recent = context.globalState.get<string[]>(RECENT_KEY, []);
  const inWorkspace = await vscode.workspace.findFiles('**/*.{pem,crt}', '**/node_modules/**', 20);

  const items: CertificatePick[] = [{ label: '$(folder-opened) Browse…', action: 'browse' }];

  if (recent.length > 0) {
    items.push({ label: 'Recent', kind: vscode.QuickPickItemKind.Separator, action: 'use' });
    items.push(...recent.map((fsPath): CertificatePick => ({ label: describeFile(fsPath), description: fsPath === currentPath ? 'current' : '', action: 'use', fsPath })));
  }

  const workspaceFiles = inWorkspace.map((uri) => uri.fsPath).filter((fsPath) => !recent.includes(fsPath));
  if (workspaceFiles.length > 0) {
    items.push({ label: 'In this workspace', kind: vscode.QuickPickItemKind.Separator, action: 'use' });
    items.push(...workspaceFiles.map((fsPath): CertificatePick => ({ label: describeFile(fsPath), action: 'use', fsPath })));
  }

  if (currentPath) {
    items.push({ label: '', kind: vscode.QuickPickItemKind.Separator, action: 'use' });
    items.push({ label: '$(close) Remove Certificate', description: describeFile(currentPath), action: 'remove' });
  }

  const choice = await vscode.window.showQuickPick(items, { title: 'CA Certificate', placeHolder: 'Choose the CA certificate file to trust' });
  if (!choice) {
    return undefined;
  }

  if (choice.action === 'remove') {
    return null;
  }

  if (choice.action === 'browse') {
    return browseForCertificate();
  }

  return choice.fsPath;
}

/**
 * Read `fsPath` as the PEM certificate requests expect (`cert-utils` reads it as text), and say
 * which certificate it is. A DER file or anything else is refused here rather than ignored later.
 */
async function checkCertificate(fsPath: string): Promise<string | undefined> {
  let text: string;
  try {
    text = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.file(fsPath)));
  } catch (error) {
    vscode.window.showErrorMessage(`Couldn't read "${describeFile(fsPath)}": ${error instanceof Error ? error.message : String(error)}`);

    return undefined;
  }

  const firstPem = text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
  if (!firstPem) {
    vscode.window.showWarningMessage(`"${describeFile(fsPath)}" isn't a PEM certificate. Requests only use PEM files (text starting with -----BEGIN CERTIFICATE-----).`);

    return undefined;
  }

  try {
    const certificate = new X509Certificate(firstPem[0]);
    const name = certificate.subject.match(/CN=([^\n]+)/)?.[1] ?? certificate.subject;

    return `${name}, valid until ${new Date(certificate.validTo).toLocaleDateString()}`;
  } catch {
    vscode.window.showWarningMessage(`"${describeFile(fsPath)}" doesn't contain a valid certificate.`);

    return undefined;
  }
}

async function applyCertificate(context: vscode.ExtensionContext, fsPath: string | null): Promise<boolean> {
  const config = vscode.workspace.getConfiguration();

  if (fsPath === null) {
    await config.update(PATH_KEY, '', vscode.ConfigurationTarget.Global);
    await config.update(ENABLED_KEY, false, vscode.ConfigurationTarget.Global);

    return true;
  }

  const summary = await checkCertificate(fsPath);
  if (!summary) {
    return false;
  }

  const recent = context.globalState.get<string[]>(RECENT_KEY, []).filter((entry) => entry !== fsPath);
  await context.globalState.update(RECENT_KEY, [fsPath, ...recent].slice(0, RECENT_LIMIT));

  // The path is written before the checkbox, so the checkbox listener finds a file and stays quiet.
  await config.update(PATH_KEY, fsPath, vscode.ConfigurationTarget.Global);
  await config.update(ENABLED_KEY, true, vscode.ConfigurationTarget.Global);
  vscode.window.showInformationMessage(`Using CA certificate ${summary}.`);

  return true;
}

function registerStatusBarItem(context: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem('bruno.caCertificate', vscode.StatusBarAlignment.Left, 99);
  item.name = 'Bruno CA Certificate';
  item.command = 'bruno.selectCaCertificateFile';

  const refresh = () => {
    const config = vscode.workspace.getConfiguration();
    const filePath = config.get<string>(PATH_KEY, '');

    if (!config.get(ENABLED_KEY, false) || !filePath) {
      item.hide();

      return;
    }

    const fileName = vscode.Uri.file(filePath).path.split('/').pop() ?? filePath;
    item.text = `$(shield) ${fileName}`;
    item.tooltip = `Bruno is trusting the custom CA certificate ${filePath}. Click to change it.`;
    item.accessibilityInformation = { label: `Custom CA certificate ${fileName}`, role: 'button' };
    item.show();
  };

  refresh();
  context.subscriptions.push(
    item,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(ENABLED_KEY) || event.affectsConfiguration(PATH_KEY)) {
        refresh();
      }
    })
  );
}

export function registerCaCertificateCommands(context: vscode.ExtensionContext): void {
  // Reached from the Command Palette, the status bar item, and the link under Certificate File Path.
  context.subscriptions.push(
    vscode.commands.registerCommand('bruno.selectCaCertificateFile', async () => {
      const choice = await pickCertificate(context);
      if (choice === undefined) {
        return;
      }

      await applyCertificate(context, choice);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('bruno.useAsCaCertificate', async (uri?: vscode.Uri) => {
      if (!uri) {
        return;
      }

      await applyCertificate(context, uri.fsPath);
    })
  );

  // A settings checkbox cannot open a dialog itself: turning the custom certificate on with no file
  // set asks for one, and turns the option back off when none is chosen, as it means nothing without one.
  // Turning it off clears the file, and clearing the file turns it off, so the two never disagree.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      const config = vscode.workspace.getConfiguration();
      if (event.affectsConfiguration(PATH_KEY) && !config.get<string>(PATH_KEY, '') && config.get(ENABLED_KEY, false)) {
        await config.update(ENABLED_KEY, false, vscode.ConfigurationTarget.Global);

        return;
      }

      if (!event.affectsConfiguration(ENABLED_KEY)) {
        return;
      }

      if (!config.get(ENABLED_KEY, false)) {
        if (config.get<string>(PATH_KEY, '')) {
          await config.update(PATH_KEY, '', vscode.ConfigurationTarget.Global);
        }

        return;
      }

      if (config.get<string>(PATH_KEY, '')) {
        return;
      }

      const choice = await pickCertificate(context);

      if (!vscode.workspace.getConfiguration().get(ENABLED_KEY, false)) {
        return;
      }

      if (choice && (await applyCertificate(context, choice))) {
        return;
      }

      await config.update(ENABLED_KEY, false, vscode.ConfigurationTarget.Global);
    })
  );

  registerStatusBarItem(context);
}
