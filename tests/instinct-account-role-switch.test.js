const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync('public/app.js', 'utf8');

test('role switch is not limited to customer/captain', () => {
  assert.match(app, /const ROLE_LABELS = \{ customer: 'عميل', captain: 'كابتن', admin: 'مدير', support: 'خدمة عملاء', developer: 'مطور' \}/);
  assert.match(app, /granted\.map\(\(role\) => `<button[^>]*data-action="switch-role" data-role="\$\{role\}"/);
  assert.match(app, /NOT limited to customer\/captain/);
});

test('previous role cache is cleared and in-flight loads cannot land', () => {
  const clear = app.slice(app.indexOf('function clearRoleScopedCache()'), app.indexOf("const app = document.getElementById('app');"));
  for (const field of ['myOrders = []', 'openOrders = []', 'admin = null', 'powerOverview = null',
    'clearSupportThreadContext()', 'captainDocuments = []', 'savedAddresses = []', 'deliveryCodes = {}',
    'notifications = []', 'teamMetrics = null', 'captainFeeOrders = []']) {
    assert.ok(clear.includes(field), field);
  }
  assert.match(clear, /roleContextGeneration \+= 1/);
  // Drafts of the same account survive; only a different account purges.
  assert.doesNotMatch(clear, /state\.draft =|supportNewDraft = empty|purgeLocalDrafts\(\)/);
  assert.match(app, /if \(identityChanged\) clearRoleScopedCache\(\);/);
  assert.match(app, /if \(!isCurrentRoleContext\(roleContext\)\) return;/);
  assert.ok((app.match(/isCurrentRoleContext\(roleContext\)/g) || []).length >= 10);
});

test('active order is first on every home and after switching', () => {
  const customer = app.slice(app.indexOf('function homeCustomer()'), app.indexOf('function captainHome()'));
  assert.ok(customer.indexOf("activeFirstSection(active, 'طلبك دلوقتي')") < customer.indexOf('locationStrip()'));
  const captain = app.slice(app.indexOf('function captainHome()'), app.indexOf('function openOrderPreview('));
  assert.ok(captain.indexOf("activeFirstSection(assigned, 'شغلك دلوقتي')") < captain.indexOf('captain-summary'));
  const admin = app.slice(app.indexOf('function adminHome()'), app.indexOf('function homeView()'));
  assert.ok(admin.indexOf("activeFirstSection(ownActiveOrders(), 'طلبك النشط')") < admin.indexOf('page-title'));
  assert.match(app, /if \(ownActiveOrders\(\)\.length\) setView\('home'\);/);
});

test('role and draft are saved across a switch', () => {
  assert.match(app, /syncDraftFromForm\(\); saveDraft\(\);\n      const result = await api\('\/api\/me\/active-role'/);
  // Server persists active_role; profile cache keeps role + granted roles.
  const server = fs.readFileSync('src/server.js', 'utf8');
  assert.match(server, /UPDATE users SET active_role=\? WHERE id=\?/);
  assert.match(app, /'role','baseRole','grantedRoles'/);
});
