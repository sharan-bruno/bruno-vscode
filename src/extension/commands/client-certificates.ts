import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import {
  getClientCertificates,
  getPassphrase,
  saveClientCertificates,
  setPassphrase
} from '../store/client-certificates';
import type { GlobalClientCertificate } from '../store/client-certificates';

const STEPS_TITLE = 'Client Certificate';

async function pickFile(title: string, currentPath: string | undefined, filters: Record<string, string[]>): Promise<string | undefined> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    ...(currentPath ? { defaultUri: vscode.Uri.file(currentPath) } : {}),
    filters: { ...filters, 'All files': ['*'] },
    title
  });

  return picked?.[0]?.fsPath;
}

/**
 * Asks for each field of a client certificate in turn, starting from `current` when editing.
 * Resolves to the certificate and its passphrase, or undefined when a step is dismissed.
 */
async function askForCertificate(
  current?: GlobalClientCertificate
): Promise<{ certificate: GlobalClientCertificate; passphrase: string } | undefined> {
  const domain = await vscode.window.showInputBox({
    title: `${STEPS_TITLE}: Domain`,
    prompt: 'The certificate is sent to requests whose URL starts with this domain. Use * as a wildcard.',
    placeHolder: 'grpcs://example.org',
    value: current?.domain ?? '',
    ignoreFocusOut: true,
    validateInput: (value) => (value.trim() ? null : 'Enter a domain')
  });
  if (domain === undefined) {
    return undefined;
  }

  const typePick = await vscode.window.showQuickPick(
    [
      { label: 'Cert & Key', description: 'A certificate file and its private key file', type: 'cert' as const },
      { label: 'PFX', description: 'A single PKCS#12 file', type: 'pfx' as const }
    ],
    { title: `${STEPS_TITLE}: Type`, ignoreFocusOut: true }
  );
  if (!typePick) {
    return undefined;
  }

  const certificate: GlobalClientCertificate = {
    id: current?.id ?? randomUUID(),
    domain: domain.trim(),
    type: typePick.type
  };

  if (typePick.type === 'cert') {
    const certFilePath = await pickFile(`${STEPS_TITLE}: Cert File`, current?.certFilePath, {
      Certificates: ['crt', 'pem', 'cer']
    });
    if (!certFilePath) {
      return undefined;
    }

    const keyFilePath = await pickFile(`${STEPS_TITLE}: Key File`, current?.keyFilePath, { Keys: ['key', 'pem'] });
    if (!keyFilePath) {
      return undefined;
    }

    certificate.certFilePath = certFilePath;
    certificate.keyFilePath = keyFilePath;
  } else {
    const pfxFilePath = await pickFile(`${STEPS_TITLE}: PFX File`, current?.pfxFilePath, { PFX: ['pfx', 'p12'] });
    if (!pfxFilePath) {
      return undefined;
    }

    certificate.pfxFilePath = pfxFilePath;
  }

  const passphrase = await vscode.window.showInputBox({
    title: `${STEPS_TITLE}: Passphrase`,
    prompt: 'Leave empty if the key has no passphrase. It is kept in VS Code secret storage, not in settings.json.',
    value: current ? await getPassphrase(current.id) : '',
    password: true,
    ignoreFocusOut: true
  });
  if (passphrase === undefined) {
    return undefined;
  }

  return { certificate, passphrase };
}

async function addClientCertificate(): Promise<void> {
  const result = await askForCertificate();
  if (!result) {
    return;
  }

  await setPassphrase(result.certificate.id, result.passphrase);
  await saveClientCertificates([...getClientCertificates(), result.certificate]);
  vscode.window.showInformationMessage(`Client certificate added for ${result.certificate.domain}`);
}

const EDIT_BUTTON: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('edit'), tooltip: 'Edit' };
const REMOVE_BUTTON: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('trash'), tooltip: 'Remove' };

type CertificateItem = vscode.QuickPickItem & { certificate: GlobalClientCertificate };

function toCertificateItems(certificates: GlobalClientCertificate[]): CertificateItem[] {
  return certificates.map((certificate) => ({
    label: certificate.domain,
    description: certificate.type === 'pfx' ? 'PFX' : 'Cert & Key',
    detail: (certificate.type === 'pfx' ? certificate.pfxFilePath : certificate.certFilePath) ?? '',
    buttons: [EDIT_BUTTON, REMOVE_BUTTON],
    certificate
  }));
}

async function editClientCertificate(certificate: GlobalClientCertificate): Promise<void> {
  const result = await askForCertificate(certificate);
  if (!result) {
    return;
  }

  await setPassphrase(result.certificate.id, result.passphrase);
  await saveClientCertificates(
    getClientCertificates().map((c) => (c.id === result.certificate.id ? result.certificate : c))
  );
}

async function removeClientCertificate(certificate: GlobalClientCertificate): Promise<void> {
  await saveClientCertificates(getClientCertificates().filter((c) => c.id !== certificate.id));
  await setPassphrase(certificate.id, '');
}

/**
 * Lists the certificates with an edit and a remove button on each; selecting one edits it.
 * The list stays open after a removal so several can be removed in a row.
 */
async function manageClientCertificates(): Promise<void> {
  const certificates = getClientCertificates();
  if (!certificates.length) {
    const choice = await vscode.window.showInformationMessage('No client certificates yet.', 'Add Client Certificate');
    if (choice) {
      await addClientCertificate();
    }

    return;
  }

  const picker = vscode.window.createQuickPick<CertificateItem>();
  picker.title = 'Client Certificates';
  picker.placeholder = 'Select a certificate to edit it';
  picker.items = toCertificateItems(certificates);

  picker.onDidTriggerItemButton(async ({ item, button }) => {
    if (button === REMOVE_BUTTON) {
      await removeClientCertificate(item.certificate);
      picker.items = toCertificateItems(getClientCertificates());
      if (!picker.items.length) {
        picker.hide();
      }

      return;
    }

    picker.hide();
    await editClientCertificate(item.certificate);
  });

  picker.onDidAccept(async () => {
    const [item] = picker.selectedItems;
    picker.hide();
    if (item) {
      await editClientCertificate(item.certificate);
    }
  });

  picker.onDidHide(() => picker.dispose());
  picker.show();
}

export function registerClientCertificateCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('bruno.addClientCertificate', addClientCertificate),
    vscode.commands.registerCommand('bruno.manageClientCertificates', manageClientCertificates)
  );
}
