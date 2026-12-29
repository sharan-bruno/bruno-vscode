/**
 * Client certificates that apply to every collection
 *
 * The certificates are the VS Code setting 'bruno.clientCertificates'. Their passphrases are kept out
 * of settings.json, which is plain text and synced, in the extension's secret storage under each
 * certificate's id.
 */

import * as vscode from 'vscode';

export const CLIENT_CERTIFICATES_KEY = 'bruno.clientCertificates';

export interface GlobalClientCertificate {
  id: string;
  domain: string;
  type: 'cert' | 'pfx';
  certFilePath?: string;
  keyFilePath?: string;
  pfxFilePath?: string;
}

let extensionContext: vscode.ExtensionContext | null = null;

export function setExtensionContext(context: vscode.ExtensionContext): void {
  extensionContext = context;
}

const passphraseKey = (id: string): string => `bruno.clientCertificate.passphrase.${id}`;

export function getClientCertificates(): GlobalClientCertificate[] {
  return vscode.workspace.getConfiguration().get<GlobalClientCertificate[]>(CLIENT_CERTIFICATES_KEY, []);
}

export async function saveClientCertificates(certificates: GlobalClientCertificate[]): Promise<void> {
  await vscode.workspace
    .getConfiguration()
    .update(CLIENT_CERTIFICATES_KEY, certificates, vscode.ConfigurationTarget.Global);
}

export async function getPassphrase(id: string): Promise<string> {
  if (!extensionContext) {
    return '';
  }

  return (await extensionContext.secrets.get(passphraseKey(id))) ?? '';
}

export async function setPassphrase(id: string, passphrase: string): Promise<void> {
  if (!extensionContext) {
    return;
  }

  if (passphrase) {
    await extensionContext.secrets.store(passphraseKey(id), passphrase);
  } else {
    await extensionContext.secrets.delete(passphraseKey(id));
  }
}
