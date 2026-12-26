import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './database.mjs';

const derive = promisify(scrypt);
const initialSuperAdminId = 'studio-owner';
export const SUPER_ADMIN = 'super-admin';
export const ADMIN = 'admin';
const roles = [SUPER_ADMIN, ADMIN, 'manager', 'team-member'];
const sessionAgeSeconds = 12 * 60 * 60;
const cookieName = 'zeno_session';
const inviteAge = 7 * 24 * 60 * 60 * 1000;
const users = db.collection('users');
const sessions = db.collection('sessions');
const dummySalt = randomBytes(16);
const sessionId = token => createHash('sha256').update(token).digest('hex');
const sessionToken = request => request.headers.cookie?.match(/(?:^|;\s*)zeno_session=([0-9a-f]{64})(?:;|$)/)?.[1];
const cookie = (token, age) => cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age;

export async function initializeAuth() {
  await Promise.all([
    users.createIndex({ email: 1 }, { unique: true }),
    users.createIndex({ inviteDigest: 1 }, { unique: true, sparse: true }),
    sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    users.updateOne({ _id: initialSuperAdminId, role: 'owner' }, { $set: { role: SUPER_ADMIN } }),
  ]);
}

export const isSuperAdmin = user => user?.role === SUPER_ADMIN;
export const hasSuperAdmin = async () => Boolean(await users.findOne({ role: SUPER_ADMIN }, { projection: { _id: 1 } }));
export const publicUser = user => ({ id: String(user._id), name: user.name, email: user.email, role: user.role });
export const listUsers = () => users.find({ role: { $in: roles } }, { projection: { _id: 0, name: 1, email: 1, role: 1 } }).sort({ email: 1 }).toArray();
export const activeAccounts = { $or: [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }] };
export const isWorkspaceOwner = user => String(user._id) === initialSuperAdminId;

export async function currentUser(request) {
  const token = sessionToken(request);
  if (!token) return null;
  const session = await sessions.findOne({ _id: sessionId(token), expiresAt: { $gt: new Date() } });
  if (!session) return null;
  const user = await users.findOne({ _id: session.userId, role: { $in: roles }, ...activeAccounts },
    { projection: { name: 1, email: 1, role: 1, sessionVersion: 1 } });
  return user && (user.sessionVersion ?? 0) === (session.sessionVersion ?? 0) ? user : null;
}

export function credentials(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (name.length > 80 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 256) {
    return null;
  }
  return { name, email, password };
}

async function insertUser({ name, email, password }, role, id) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64);
  const user = { ...(id && { _id: id }), name, email, role, salt: salt.toString('hex'), passwordHash: hash.toString('hex') };
  try {
    await users.insertOne(user);
    return user;
  } catch (error) {
    if (error.code === 11000) return null;
    throw error;
  }
}

export async function bootstrapSuperAdmin(values) {
  if (await hasSuperAdmin()) return null;
  return insertUser(values, SUPER_ADMIN, initialSuperAdminId);
}

export const validRole = role => roles.includes(role);
export const createUser = (values, role) => insertUser(values, role);

function inviteSecret() {
  const token = randomBytes(32).toString('hex');
  return { token, digest: sessionId(token), expiresAt: new Date(Date.now() + inviteAge) };
}

export async function inviteUser({ name, email, role }) {
  const invite = inviteSecret();
  const result = await users.insertOne({
    name, email, role, accountStatus: 'invited', inviteOnly: true, inviteDigest: invite.digest, inviteExpiresAt: invite.expiresAt, teamRevision: 1,
  });
  return { id: String(result.insertedId), token: invite.token, expiresAt: invite.expiresAt };
}

export async function renewInvite(id) {
  const invite = inviteSecret();
  const result = await users.updateOne({ _id: id, accountStatus: { $in: ['invited', 'inactive'] }, inviteOnly: true },
    { $set: { accountStatus: 'invited', inviteDigest: invite.digest, inviteExpiresAt: invite.expiresAt }, $inc: { teamRevision: 1 } });
  return result.matchedCount ? { id: String(id), token: invite.token, expiresAt: invite.expiresAt } : null;
}

export async function acceptInvite(token, password) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token) || typeof password !== 'string' || password.length < 12 || password.length > 256) return false;
  const filter = { inviteDigest: sessionId(token), accountStatus: 'invited', inviteExpiresAt: { $gt: new Date() } };
  if (!(await users.findOne(filter, { projection: { _id: 1 } }))) return false;
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64);
  const accepted = await users.updateOne({ ...filter, inviteExpiresAt: { $gt: new Date() } }, {
    $set: { accountStatus: 'active', salt: salt.toString('hex'), passwordHash: hash.toString('hex') },
    $unset: { inviteDigest: '', inviteExpiresAt: '', inviteOnly: '' }, $inc: { teamRevision: 1 },
  });
  return !!accepted.matchedCount;
}

export async function verifyUser({ email, password }) {
  const user = await users.findOne({ email, role: { $in: roles }, ...activeAccounts });
  const salt = user ? Buffer.from(user.salt, 'hex') : dummySalt;
  const hash = await derive(password, salt, 64);
  return user && timingSafeEqual(hash, Buffer.from(user.passwordHash, 'hex')) ? user : null;
}

export async function beginSession(user, request) {
  const previous = sessionToken(request);
  if (previous) await sessions.deleteOne({ _id: sessionId(previous) });
  const token = randomBytes(32).toString('hex');
  await sessions.insertOne({
    _id: sessionId(token), userId: user._id,
    sessionVersion: user.sessionVersion ?? 0,
    expiresAt: new Date(Date.now() + sessionAgeSeconds * 1000),
  });
  return cookie(token, sessionAgeSeconds);
}

export async function endSession(request) {
  const token = sessionToken(request);
  if (token) await sessions.deleteOne({ _id: sessionId(token) });
  return cookie('', 0);
}
