import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { bootstrapSuperAdmin, credentials, hasSuperAdmin, initializeAuth } from './auth.mjs';
import { closeDatabase } from './database.mjs';

let prompt;
try {
  await initializeAuth();
  if (await hasSuperAdmin()) {
    console.log('A super admin already exists. Sign in as a super admin to create other accounts.');
  } else {
    if (!process.stdin.isTTY) throw new Error('Run this command in an interactive terminal.');
    let hidden = false;
    const output = new Writable({
      write(chunk, encoding, callback) {
        if (hidden) callback();
        else process.stdout.write(chunk, encoding, callback);
      },
    });
    prompt = createInterface({ input: process.stdin, output, terminal: true });
    prompt.on('SIGINT', () => {
      prompt.close();
      process.exit(130);
    });
    const name = await prompt.question('Full name: ');
    const email = await prompt.question('Email address: ');
    async function passwordPrompt(label) {
      process.stdout.write(label);
      hidden = true;
      try {
        return await prompt.question('');
      } finally {
        hidden = false;
        process.stdout.write('\n');
      }
    }
    const password = await passwordPrompt('Password (12 characters minimum): ');
    const confirmation = await passwordPrompt('Confirm password: ');
    const values = credentials({ name, email, password });
    if (!values?.name) throw new Error('Enter a name, a valid email, and a password between 12 and 256 characters.');
    if (password !== confirmation) throw new Error('The passwords do not match.');
    if (!(await bootstrapSuperAdmin(values))) throw new Error('The initial account already exists or that email is in use.');
    console.log('Super admin created. Sign in to Studio OS with that email.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  prompt?.close();
  await closeDatabase();
}
