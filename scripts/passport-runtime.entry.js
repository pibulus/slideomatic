/**
 * Slide-o-matic Passport Runtime Bundle Entry.
 *
 * Imports strictly from the vendored canonical `modules/softstack-passport/`
 * plus `qrcode` so the zero-build Slide-o-matic browser pages get the exact
 * canonical Passport v2 controller, DiceBear avatars, Visa Stamps, and local QR.
 */

import QRCode from 'qrcode';
import {
  generatePassphrase,
  normalizePassphrase,
  parseFourWordPasskey,
  cardSeedFor,
  generateMemberIdentity,
} from '../modules/softstack-passport/identity.js';
import { mountPassportCard } from '../modules/softstack-passport/controller.js';
import { renderPassportChip } from '../modules/softstack-passport/card.html.js';
import { selectSkin } from '../modules/softstack-passport/skins.js';
import {
  applyPasskeyInputEvent,
  normalizePasskeySubmit,
} from '../modules/softstack-passport/passkey-input.js';
import {
  buildPassportAvatar,
  readCustomPassportAvatar,
  saveCustomPassportAvatar,
  clearCustomPassportAvatar,
  compressAvatarImageFile,
} from '../modules/softstack-passport/avatar.js';

export async function qrToDataUrl(url) {
  if (!url) return '';
  try {
    return await QRCode.toDataURL(url, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#1e1714', light: '#fffef7' },
    });
  } catch {
    return '';
  }
}

export {
  mountPassportCard,
  renderPassportChip,
  selectSkin,
  applyPasskeyInputEvent,
  normalizePasskeySubmit,
  generatePassphrase,
  normalizePassphrase,
  parseFourWordPasskey,
  cardSeedFor,
  generateMemberIdentity,
  buildPassportAvatar,
  readCustomPassportAvatar,
  saveCustomPassportAvatar,
  clearCustomPassportAvatar,
  compressAvatarImageFile,
};
