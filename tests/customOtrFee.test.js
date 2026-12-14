import test from 'node:test';
import assert from 'node:assert/strict';
import { OTRProfile } from '../src/models/OTRProfile.js';
import { updateOtrRegistrationFee } from '../src/controllers/feeController.js';

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test('OTRProfile schema: registrationFeeAmount defaults to 500 with history array', () => {
  const doc = new OTRProfile({
    otrNumber: 'BLA202699999',
    fullName: 'QA Test Student',
    email: 'qa.otr@example.com',
    phone: '9000099999',
  });
  assert.equal(doc.registrationFeeAmount, 500);
  assert.equal(doc.registrationFeeStatus, 'PENDING');
  assert.ok(Array.isArray(doc.registrationFeeHistory));
});

test('updateOtrRegistrationFee: rejects negative fee and missing reason', async () => {
  const resNeg = createMockRes();
  await updateOtrRegistrationFee(
    { params: { id: '123' }, body: { newFee: -100, reason: 'Invalid' }, user: { id: 'u1', roleName: 'ADMIN' } },
    resNeg,
    () => {}
  );
  assert.equal(resNeg.statusCode, 400);

  const resReason = createMockRes();
  await updateOtrRegistrationFee(
    { params: { id: '123' }, body: { newFee: 300, reason: '   ' }, user: { id: 'u1', roleName: 'ADMIN' } },
    resReason,
    () => {}
  );
  assert.equal(resReason.statusCode, 400);
});

test('updateOtrRegistrationFee: blocks reducing already PAID registration fee', async () => {
  const origFindById = OTRProfile.findById;
  OTRProfile.findById = async () => ({
    _id: 'otr1',
    registrationFeeAmount: 500,
    registrationFeeStatus: 'PAID',
    registrationFeeHistory: [],
  });
  try {
    const res = createMockRes();
    await updateOtrRegistrationFee(
      { params: { id: 'otr1' }, body: { newFee: 300, reason: 'Discount' }, user: { id: 'u1', roleName: 'ADMIN' } },
      res,
      () => {}
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /already PAID/i);
  } finally {
    OTRProfile.findById = origFindById;
  }
});
