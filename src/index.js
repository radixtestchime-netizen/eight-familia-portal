/* エイトファミリア社内ポータル - Cloudflare Worker バックエンド
 * 役割:
 *  - 簡易パスワードによるサイト全体のアクセス制御（署名付きCookieセッション）
 *  - 物件情報の登録・一覧をD1データベースに保存
 *  - マイソクPDFをR2に保存・配信
 *  - プッシュ通知（Web Push／VAPID）の送信
 */
import webpush from 'web-push';
import { connect } from 'cloudflare:sockets';

const PROPERTY_FIELDS = [
  'status', 'endSettlementDate', 'bank', 'propertyName', 'sourceSite',
  'sourceSiteDate', 'price', 'saleStartDate', 'cancellationDate',
  'customerName', 'assignee', 'registrationStatus', 'salesActivity',
  'management', 'notes', 'myosokuAssetId'
];

/* quickLinks: 「よく使うリンク」をユーザーごとに追加・削除できるようにするための項目。
 * {title, url}[] をJSON文字列として1列（TEXT）に保存する。 */
/* 同僚がGoogle側で非公開にした予定の番号。見つけた時点ですぐ覚え、消さない。
 * ポータル側を非公開にそろえる書き込みの前・失敗した時・書き込みと一覧の取得が重なった時でも、
 * /api/portal-events が中身を返さないようにするための控え（同じ処理の器の中だけ）。
 * ポータル側は一度非公開になると公開に戻さないので、消さなくても表示は食い違わない。 */
const PRIVATE_GID_FALLBACK = new Set();
/* 招待された人のGoogleにも同じ番号の予定があるので、「作った人」と番号の組で覚える */
function rememberPrivateGids(creatorId, gids) {
  (gids || []).forEach(function (g) { if (g && creatorId) PRIVATE_GID_FALLBACK.add(creatorId + '|' + g); });
}
function forgetPrivateGid(creatorId, gid) {
  if (creatorId && gid) PRIVATE_GID_FALLBACK.delete(creatorId + '|' + gid);
}
function isRememberedPrivateGid(creatorId, gid) {
  return !!gid && !!creatorId && PRIVATE_GID_FALLBACK.has(creatorId + '|' + gid);
}

const USER_EDITABLE_FIELDS = ['department', 'role', 'quickLinks', 'title', 'workflowLastSeenAt', 'themeAccent', 'themeBg', 'calendarColor', 'calendarWatchIds', 'calendarViewMode', 'notifyEmail', 'emailNotifyOff', 'hiddenQuickLinks', 'notifyPrefs', 'phone', 'workEmail'];

const PROGRESS_FIELDS = [
  'propertyId', 'progressStatus', 'settlementDate', 'purchaseNo', 'roomNumber', 'companion', 'site', 'notes',
  // 契約
  'contractReferrer', 'contractInterestRate', 'contractJaccsPhone', 'contractMiscFeeType',
  'contractOffice1', 'contractCredit', 'contractSealCert', 'contractVideoWatched',
  // 審査
  'screeningEcpj', 'screeningYears', 'screeningJaccsDate', 'screeningEstimatedDate',
  'screeningRequest1', 'screeningRepaymentSheet', 'screeningResidenceCert', 'screeningPaymentConfirm',
  // 日程調整
  'scheduleInterestRate', 'schedulePersonalCredit', 'scheduleJaccsTime', 'scheduleMiscFeeType',
  'scheduleLoanChange1', 'scheduleApplication', 'scheduleTaxRecent', 'scheduleSavingsEvidence',
  // 決済業務
  'settlementYears', 'settlementPersonalCreditRequestDate', 'settlementBankIdentityCheck', 'settlementRemainingBalance',
  'settlementInvoiceCheck1', 'settlementIdentity', 'settlementTaxPrevYear', 'settlementOrPasswordSetup',
  // 司法書士
  'scrivenerCollection', 'scrivenerMainScreening', 'scrivenerBankDate', 'scrivenerPurchaseSettlement',
  'scrivenerCustomerCollection1', 'scrivenerRtHomeDocs', 'scrivenerTaxTwoYearsAgo', 'scrivenerOrVideoWatched',
  // 必要書類
  'docsVacancy', 'docsMainScreeningRequestDate', 'docsBankTime', 'docsAcDate',
  'docsShipping1', 'docsWithholding', 'docsTaxDirectRecent', 'docsOrPreSettlement',
  // 公的書類
  'officialContractDate', 'officialMissingDocs', 'officialSettlementPayment', 'officialOpsDeptDate',
  'officialOffice2', 'officialTaxFinalized', 'officialTaxPrevYearPayment', 'officialOrTwoDaysBefore',
  // 金融機関別対応
  'bankContractDocPrep', 'bankStampDuty', 'bankPayment', 'bankPaymentDate', 'bankInsuranceIssued',
  'bankResidenceCheck', 'bankCashType',
  'bankSettlementDate', 'bankSettlementTime', 'bankSettlementLocation', 'bankDocsHandover',
  'bankScrivenerCallTime1', 'bankScrivenerCallDate', 'bankScrivenerCallTime2',
  'bankLoanSettlementDoc', 'bankFireInsuranceCreate', 'bankFireInsuranceStore', 'bankFireInsuranceBooking', 'bankValuationCert',
  'bankRequest2'
];

/* D1（Cloudflareのデータベース）は1テーブルにつき列数の上限が100までのため、
 * 金融機関別対応の残りの項目（②融資額変更以降）は progress_bank_ext という
 * 別テーブルに分けて保存し、API側で1件のレコードとして結合して返す。 */
const BANK_EXT_FIELDS = [
  'bankLoanChange2', 'bankInvoiceCheck2', 'bankCustomerCollection2', 'bankShipping2',
  'bankQualification', 'bankPayslip', 'bankOwnedPropertyRepaymentSchedule', 'bankOwnedPropertyCertificate',
  'bankOwnedPropertyLease', 'bankAccount', 'bankAccountOpeningStatus', 'bankGroupCreditInsurance', 'bankHealthCheckup',
  'bankTaxTwoYearsAgoPayment', 'bankResidentTaxRecentPayment', 'bankResidentTaxPrevYearPayment', 'bankAddressHistory', 'bankTaxPayment',
  'bankSbjRiskConfirmation', 'bankSbjWorkHistory', 'bankSbjRepaymentCheck', 'bankSbjPreSettlement', 'bankSbjFireUpload',
  'bankRExpenseDetail', 'bankRResidenceCheck', 'bankUiFireInsurance'
];

/* ここから「物件登録 / 販売中物件一覧 / 案件進捗表」の新セット。
 * 既存の properties / progress_records とは完全に独立した新規テーブル（properties2 / deals2）。
 * id・propertyNo・status・createdAt・updatedAt は別管理のため PROPERTY2_FIELDS には含めない。 */
const PROPERTY2_FIELDS = [
  'propertyName', 'category', 'postalCode', 'address',
  'railway1', 'station1', 'walk1', 'railway2', 'station2', 'walk2',
  'builtDate', 'buildingManager', 'structure', 'totalUnits', 'buildingArea', 'totalExclusiveArea',
  'roomNumber', 'layout', 'direction', 'exclusiveAreaWall', 'exclusiveAreaRegistry', 'equipment',
  'appraisalBank', 'insightValuation', 'saleStartDate', 'valuationDate', 'salesMargin', 'distributionMargin', 'pocasaMargin', 'valuationAmount',
  'ownerChangeNotice', 'directDebitForm', 'leaseGuaranteeDocDate', 'keyReceivedDate', 'contractDocReceivedDate',
  'managementFee', 'repairReserveFee', 'managementReserveFee', 'repairReserveFund',
  'propertyTaxLand', 'propertyTaxBuilding', 'cityPlanningTaxLand', 'cityPlanningTaxBuilding', 'totalFixedCityTax',
  'seller', 'broker', 'outsourcingContractor', 'stampDuty',
  'purchasePrice', 'purchaseDeposit', 'purchaseInterim', 'purchaseBalance', 'purchaseBrokerFee', 'purchaseOutsourcingFee', 'purchaseTotalPrice',
  'occupiedOrVacant', 'rent', 'managementFeeRental', 'depositGuarantee', 'otherRentalRelated',
  'priorContractExists', 'docDeadline', 'missingDocs', 'purchaseContractDate', 'purchaseSite', 'purchaseSettlementDate',
  'registrationType', 'registrationFlow', 'scrivenerPurchase1', 'scrivenerPurchase2', 'cancellationDate', 'thirdPartySale',
  'borrowingBank', 'borrowingAmount', 'borrowingDeadline', 'borrowingInterestRate', 'scrivenerBorrowing', 'borrowingCancellationDate',
  /* 販売中物件一覧のトップ画面表示項目、および物件登録画面からのマイソク登録用（後日追加） */
  'endSettlementDate', 'bank', 'customerName', 'assignee', 'salesActivity', 'management', 'registrationStatus',
  'sbjStatus', 'aeonStatus', 'myosokuAssetId', 'sbjMyosokuAssetId', 'aeonMyosokuAssetId',
  'notes'
];

/* deals2（案件進捗表）。id・property2Id・createdAt・updatedAt は別管理のため含めない。
 * dealXxx は物件情報の新規登録項目と同じもの（案件化フォーム）、それ以外は進捗管理表エクセル由来。 */
const DEAL_FIELDS = [
  'dealStatus', 'dealEndSettlementDate', 'dealBank', 'dealSourceSite', 'dealSourceSiteDate', 'dealPrice',
  'dealSaleStartDate', 'dealCancellationDate', 'dealCustomerName', 'dealAssignee', 'dealRegistrationStatus',
  'dealSalesActivity', 'dealManagement', 'dealNotes', 'dealMyosokuAssetId',
  // 申込
  'appPrice', 'appLoanAmount', 'appInterestRate', 'appYears', 'appCustomerType', 'appFinalTaxReturn', 'appMiscFee', 'appCb', 'appPocasa',
  // 必要書類
  'docsAppForm', 'docsDealConfirm', 'docsCbSvConfirm', 'docsAccountIssue', 'docsWorkHistory',
  'docsLicense', 'docsInsuranceCard', 'docsWithholding', 'docsTaxCert', 'docsResidentCert', 'docsSealCert',
  'docsFinalTaxReturn2', 'docsTaxPaymentCert', 'docsHomeCert', 'docsOwnedPropRepaySchedule', 'docsOwnedPropLease',
  'docsOwnedPropCert', 'docsOtherLoanRepaySchedule', 'docsQualification',
  'docsApurausTax', 'docsApurausSealCert',
  // スケジュール（SBJ/イオン選択）
  'scheduleBankChoice',
  'sbjApplicationDate', 'sbjWebSendDate', 'sbjSend', 'sbjExplainContractDate', 'sbjTime', 'sbjSend2',
  'sbjProgress', 'sbjBankTelResponse', 'sbjGroupCreditInsurance', 'sbjVideoWatched', 'sbjPostApprovalProcess',
  'sbjSettlementDateTime', 'sbjSettlementLocation', 'sbjSettlementDocsHandover', 'sbjSettlementDate',
  'aeonApplicationDate', 'aeonWebSendDate', 'aeonSend', 'aeonExplainContractDate', 'aeonTime', 'aeonSend2',
  'aeonProgress', 'aeonSettlementDocsReceive', 'aeonVideoWatched', 'aeonAccountRegistration',
  'aeonSettlementDateTime', 'aeonSettlementLocation', 'aeonSettlementDocsHandover', 'aeonSettlementDate',
  // 金消
  'closingDate', 'closingTime', 'closingLocation', 'closingAttendee', 'closingScrivener',
  'closingRegistrationRequestMail', 'closingFireInsuranceRequestMail', 'closingBuildingMgmtDocs',
  'closingMgmtOutsourceContract', 'closingPocasa', 'closingInvoice'
];

/* 「進捗管理表」（レガシーのExcel進捗管理表を再現した新しい独立画面）用のフィールド一覧。
 * 既存の properties2 / deals2 / progress_records とは完全に独立した新規テーブル
 * （progress_table_deals）・新規画面。 id・createdAt・updatedAt は別管理のため含めない。 */
/* 「進捗管理表」の一覧・検索に使う基本項目。D1（SQLite）のテーブル列数上限に
 * 収まるよう、この基本項目だけを実列として持つ（progress_table_deals）。
 * id・createdAt・updatedAt は別管理のため含めない。 */
const PT_DEAL_BASE_FIELDS = [
  'purchaseNo', 'propertyName', 'roomNumber', 'assignee', 'companion', 'site', 'settlementDate',
  'contractorName', 'bankName', 'referrer', 'progressStatus', 'notes'
];

/* グループ化された詳細項目（物件情報・契約・審査…金融機関別対応）。列数が非常に多く
 * （130以上）、D1は1テーブルあたりの列数に上限があり実列化できないため、
 * progress_table_deals.dataJson にまとめてJSON文字列として保存する。
 * 保存・取得時にこの一覧を使って dataJson ⇔ フラットなオブジェクトを相互変換する
 * （insertPtDeal／updatePtDeal／GET一覧の展開処理を参照）。 */
const PT_DEAL_GROUP_FIELDS = [
  // 物件情報
  'piAddress', 'piNearestStation', 'piRailway', 'piNewOrUsed', 'piWalkMinutes', 'piTiming',
  'piMgmtFee', 'piRepairReserve', 'piMgmtReserve', 'piReserveFund', 'piRent', 'piDepositOther',
  'piPropertyTax', 'piCityPlanningTax', 'piSeller', 'piBroker', 'piMarketingContractor',
  'piPurchasePrice', 'piEarnestMoney', 'piBalance', 'piPurchaseFee', 'piOutsourcingFee',
  'piPurchaseInterestDate', 'piPurchaseSettlementDate', 'piRegistrationType', 'piReserveDeadline',
  'piBorrowingAmount', 'piBorrowingDeadline', 'piInterestRate', 'piLoanAmount', 'piBorrowingBank',
  'piScrivenerHandling', 'piGracePeriodDate', 'piPurchaseNotes', 'piValuationBank',
  'piFullNextPercent', 'piBalanceOfPayments', 'piFireInsuranceTel', 'piApplicationMethod', 'piApplicationDate',
  // 契約
  'coEcpj', 'coInterestRate', 'coYears', 'coCollection', 'coVacancy', 'coScheduledDate',
  'coDocPrep', 'coStamp', 'coPayment', 'coPaymentDate', 'coInsuranceIssue',
  // 審査
  'scInterestRate', 'scYears', 'scPersonalCredit', 'scPersonalCreditDate', 'scMainReview',
  'scMainReviewDate', 'scMissingDocs', 'scEmploymentCheck', 'scMoneyType',
  // 日程調整
  'sdJaccsPhone', 'sdJaccsDate', 'sdJaccsTime', 'sdBankIdCheck', 'sdBankDate', 'sdBankTime',
  // 決済業務
  'stMiscFeeExists', 'stRepaymentDate', 'stMiscFeeType', 'stBalance', 'stPurchaseStatement',
  'stAcDate', 'stOpsDeptDate', 'stLoanStatement', 'stFirePrep', 'stFireFiled', 'stFireBooked', 'stValuationCert',
  // 司法書士①
  'sv1Office', 'sv1Request', 'sv1TaxChange', 'sv1InvoiceConfirm', 'sv1CustomerCollect', 'sv1Shipping',
  // 司法書士②
  'sv2Office', 'sv2Request', 'sv2LoanChange', 'sv2InvoiceConfirm', 'sv2CustomerCollect', 'sv2Shipping',
  // 必要書類
  'dnCreditHistory', 'dnRepayRatioSheet', 'dnApplicationForm', 'dnIdentity', 'dnRtHomeDoc',
  'dnWithholding', 'dnFinalTaxReturn', 'dnQualification', 'dnPayslip', 'dnOwnedPropRepaySchedule',
  'dnOwnedPropCert', 'dnOwnedPropAsset', 'dnAccount', 'dnAccountOpenStatus', 'dnGroupCreditInsurance', 'dnHealthCheck',
  // 公的書類
  'pdSealCert', 'pdResidentCert', 'pdTaxRecent', 'pdTaxLastYear', 'pdTaxTwoYearsAgo',
  'pdTaxPaymentRecent', 'pdTaxPaymentLastYear', 'pdTaxPaymentTwoYearsAgo', 'pdResidentTaxRecent',
  'pdResidentTaxLastYear', 'pdAddressHistory', 'pdTaxPayment',
  // 金融機関別対応
  'bsJutakuVideo', 'bsTransferConfirmDoc', 'bsDepositEvidence', 'bsOrPasswordSetup', 'bsOrAssetCheck',
  'bsOrPreSettlement', 'bsOrTwoDayPrior', 'bsSbjRiskDoc', 'bsSbjProposal', 'bsSbjRepayRatioConfirm',
  'bsSbjPreSettlement', 'bsSbjFireUpload', 'bsRMiscFeeDetail', 'bsREmploymentCheck', 'bsUiFireInsurance'
];

/* 賃貸空室管理表（vacancy_listings）。既存のどのテーブルとも独立した新規テーブル。
 * id・createdAt・updatedAt は別管理のため含めない。floorPlanAssetId は募集図面
 * PDFを /api/upload にアップロードした結果のID（deals2.dealMyosokuAssetId と同じ考え方）。 */
const VACANCY_FIELDS = [
  'propertyName', 'applicationStatus', 'moveOutDate', 'moveInAvailableDate', 'floorPlanAssetId',
  'keyBoxLocation', 'keyBoxNumber', 'campaignInfo', 'notes'
];

/* 顧客マスタ（customers）。既存の物件情報／物件登録とは独立した新規テーブル。
 * id・customerNo・name・propertyLoans・otherLoans・createdAt・updatedAt は
 * 別管理のため CUSTOMER_FIELDS には含めない。
 * propertyLoans（所有物件の借入情報）・otherLoans（その他借入情報）はお客様によって
 * 件数が異なるため、それぞれ配列をJSON文字列としてTEXT列に保存する。 */
const CUSTOMER_FIELDS = [
  'inflowSource', 'assignee', 'kana', 'gender', 'birthDate', 'age',
  'phone', 'email', 'familyStructure', 'postalCode', 'address', 'housingType', 'rentOrLoan',
  'employer', 'employerAddress', 'employmentDate', 'yearsOfService', 'annualIncome',
  'documentMailingAddress'
];

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30日

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

/* アップロードされたファイル（ワークフロー添付・タスク添付・Wiki添付）の配信時に
 * 付けるヘッダーを決める。ブラウザが申告したContent-Typeをそのまま信じて
 * Content-Disposition: inline で返していたため、HTMLやSVGをアップロードされると
 * ポータルと同じオリジンでJavaScriptが実行できてしまう（保存型XSS）問題があった。
 * 画像・PDFなど「中身を見るだけで安全」と確認できる種類だけ inline（プレビュー）を
 * 許可し、それ以外はすべて attachment（ダウンロードのみ）にする。あわせて
 * X-Content-Type-Options: nosniff を必ず付け、ブラウザ側での種類の自動判定（スニッフィング）
 * によるすり抜けも防ぐ。 */
var SAFE_INLINE_CONTENT_TYPES = [
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'application/pdf'
];
function fileResponseHeaders(contentType, fileName) {
  var headers = new Headers();
  var safeType = (contentType || '').split(';')[0].trim().toLowerCase();
  var isSafeInline = SAFE_INLINE_CONTENT_TYPES.indexOf(safeType) !== -1;
  headers.set('Content-Type', isSafeInline ? safeType : 'application/octet-stream');
  headers.set('X-Content-Type-Options', 'nosniff');
  var disposition = isSafeInline ? 'inline' : 'attachment';
  headers.set('Content-Disposition', disposition + '; filename="' + encodeURIComponent(fileName || 'file') + '"');
  headers.set('Cache-Control', 'private, max-age=0, must-revalidate');
  return headers;
}

function toBase64Url(bytes) {
  var bin = '';
  for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacSign(value, secret) {
  var enc = new TextEncoder();
  var key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  var sig = await crypto.subtle.sign('HMAC', key, enc.encode(value));
  return toBase64Url(new Uint8Array(sig));
}

/* セッションCookieは「どのユーザーとしてログインしているか」を保持する
 * （userId + 有効期限 + セッション版番号をHMAC署名）。以前の「サイト共通パスワード」
 * 方式から、ユーザーごとの本人認証（初回ログイン時にパスワードを設定）へ切り替えた。
 *
 * セッション版番号（sessionVersion）は、パスワードがリセットされるたびに
 * ＋1される（handleSetPassword・管理者による設定リンク発行）。isAuthed側で
 * 都度この番号をDBの現在値と突き合わせることで、パスワードリセット後は
 * それ以前に発行された古いCookieをすぐに無効化できる（コードレビュー指摘7）。 */
async function makeSessionCookie(env, userId) {
  var verRow = await env.DB.prepare('SELECT sessionVersion FROM users WHERE id = ?').bind(userId).first();
  var ver = (verRow && typeof verRow.sessionVersion === 'number') ? verRow.sessionVersion : 0;
  var exp = Date.now() + SESSION_MAX_AGE_SECONDS * 1000;
  var payload = userId + '|' + String(exp) + '|' + String(ver);
  var sig = await hmacSign(payload, env.SESSION_SECRET);
  var token = payload + '.' + sig;
  return 'session=' + encodeURIComponent(token) +
    '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + SESSION_MAX_AGE_SECONDS;
}

function clearSessionCookie() {
  return 'session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0';
}

/* Cookieが有効なら、ログイン中のユーザーIDを返す（無効・期限切れなら false）。
 * 以前は署名の一致確認が `!==` の通常比較だったため、理論上はタイミング差を
 * 使った推測の余地があった（コードレビュー指摘7）。timingSafeEqualHexによる
 * 一定時間比較に変更。また、社員が存在するか（削除されていないか）と、
 * セッション版番号がDBの現在値と一致するか（パスワードリセット等で失効させられて
 * いないか）も、認証のたびに確かめるようにした（同指摘）。
 * payloadは `userId|exp|ver` の3要素だが、この変更前に発行済みの古いCookie
 * （`userId|exp` の2要素）にも対応し、その場合は版番号0として扱う
 * （デプロイ直後に全社員が強制ログアウトになるのを避けるため）。 */
async function isAuthed(request, env) {
  var cookieHeader = request.headers.get('Cookie') || '';
  var match = cookieHeader.match(/(?:^|;\s*)session=([^;]+)/);
  if (!match) return false;
  var token = decodeURIComponent(match[1]);
  var parts = token.split('.');
  if (parts.length !== 2) return false;
  var payload = parts[0], sig = parts[1];
  var expected = await hmacSign(payload, env.SESSION_SECRET);
  if (!timingSafeEqualHex(expected, sig)) return false;
  var segs = payload.split('|');
  if (segs.length !== 2 && segs.length !== 3) return false;
  var userId = segs[0];
  var exp = Number(segs[1]);
  var tokenVer = segs.length === 3 ? Number(segs[2]) : 0;
  if (!userId || isNaN(exp) || exp < Date.now()) return false;
  var userRow = await env.DB.prepare('SELECT sessionVersion FROM users WHERE id = ?').bind(userId).first();
  if (!userRow) return false; // 削除済みの社員
  var currentVer = (typeof userRow.sessionVersion === 'number') ? userRow.sessionVersion : 0;
  if (tokenVer !== currentVer) return false; // パスワードリセット等でこのCookieは失効済み
  return userId;
}

function toHex(bytes) {
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    var h = bytes[i].toString(16);
    hex += h.length === 1 ? '0' + h : h;
  }
  return hex;
}

function fromHex(hex) {
  var bytes = new Uint8Array(hex.length / 2);
  for (var i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}

function randomSaltHex() {
  return toHex(crypto.getRandomValues(new Uint8Array(16)));
}

/* パスワードはPBKDF2（SHA-256・10万回反復）でユーザーごとのsalt付きハッシュとして保存する。
 * 平文パスワードやハッシュをAPIレスポンスに含めてはいけない。 */
async function hashPassword(password, saltHex) {
  var enc = new TextEncoder();
  var keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
  var bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromHex(saltHex), iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return toHex(new Uint8Array(bits));
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var result = 0;
  for (var i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

async function verifyPassword(password, saltHex, expectedHashHex) {
  var computed = await hashPassword(password, saltHex);
  return timingSafeEqualHex(computed, expectedHashHex);
}

/* 使い捨ての初回設定トークン用。トークン自体は高いエントロピーの乱数なので
 * 低速なPBKDF2は不要で、SHA-256のダイジェストをDBに保存する（漏れても
 * トークンそのものは復元できない）。 */
async function sha256Hex(value) {
  var enc = new TextEncoder();
  var digest = await crypto.subtle.digest('SHA-256', enc.encode(value));
  return toHex(new Uint8Array(digest));
}

function randomUrlSafeToken() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
}

var PASSWORD_SETUP_TOKEN_TTL_MS = 48 * 60 * 60 * 1000; // 48時間

/* 未認証でも呼べる、ログイン画面用のユーザー一覧。
 * 以前はここに hasPassword（パスワード設定済みかどうか）を含めており、
 * ログイン画面がそれを見て「初回ログイン＝誰でもパスワードを新規に設定できる」
 * 画面に自動で切り替えていたため、未設定のユーザーIDさえ分かれば本人以外でも
 * パスワードを設定してログインできてしまっていた（アカウント乗っ取りの穴）。
 * 初回設定・リセット後の再設定は、管理者が発行する使い捨てトークン付きの
 * リンク（handleIssuePasswordSetupLink）経由でしか行えないようにしたため、
 * この一覧はもう hasPassword を返す必要が無く、返さない。 */
async function handleAuthUsersList(env) {
  var result = await env.DB.prepare('SELECT id, name, department, title FROM users ORDER BY name').all();
  var rows = (result.results || []).map(function (u) {
    return { id: u.id, name: u.name, department: u.department, title: u.title };
  });
  return json(rows);
}

/* 初回ログイン時／管理者によるリセット後のパスワード設定。
 * 管理者が発行した使い捨てトークン（handleIssuePasswordSetupLink）が
 * 有効な場合のみ実行できる（userIdを知っているだけでは実行できない）。 */
async function handleSetPassword(request, env) {
  var body;
  try { body = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
  if (!body || typeof body.userId !== 'string' || typeof body.password !== 'string' || typeof body.token !== 'string' || !body.token) {
    return json({ error: 'invalid_request' }, 400);
  }
  /* コードレビュー指摘8：最短4文字では短すぎるため8文字以上に引き上げ。 */
  if (body.password.length < 8) return json({ error: 'password_too_short' }, 400);
  var user = await env.DB.prepare('SELECT id, passwordHash, passwordSetupTokenHash, passwordSetupTokenExpiresAt FROM users WHERE id = ?').bind(body.userId).first();
  if (!user) return json({ error: 'user_not_found' }, 404);
  if (user.passwordHash) return json({ error: 'already_set' }, 409);
  if (!user.passwordSetupTokenHash || !user.passwordSetupTokenExpiresAt) return json({ error: 'invalid_or_expired_token' }, 403);
  if (new Date(user.passwordSetupTokenExpiresAt).getTime() < Date.now()) return json({ error: 'invalid_or_expired_token' }, 403);
  var providedHash = await sha256Hex(body.token);
  if (!timingSafeEqualHex(providedHash, user.passwordSetupTokenHash)) return json({ error: 'invalid_or_expired_token' }, 403);
  var salt = randomSaltHex();
  var hash = await hashPassword(body.password, salt);
  await env.DB.prepare('UPDATE users SET passwordHash = ?, passwordSalt = ?, passwordSetupTokenHash = NULL, passwordSetupTokenExpiresAt = NULL, sessionVersion = sessionVersion + 1 WHERE id = ?')
    .bind(hash, salt, user.id).run();
  var cookie = await makeSessionCookie(env, user.id);
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': cookie }
  });
}

async function handleLogin(request, env) {
  /* ログイン試行の回数制限（コードレビュー指摘8）。接続元IPごとに60秒間で
   * 10回まで。LOGIN_RATE_LIMITERはwrangler.tomlで宣言したレート制限バインディング
   * （ローカル開発環境など、バインディングが存在しない場合はスキップする）。 */
  if (env.LOGIN_RATE_LIMITER) {
    var loginIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    try {
      var rl = await env.LOGIN_RATE_LIMITER.limit({ key: loginIp });
      if (!rl.success) return json({ error: 'rate_limited' }, 429);
    } catch (e) { /* レート制限機構自体の失敗でログインを止めない */ }
  }
  var body;
  try { body = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
  if (!body || typeof body.userId !== 'string' || typeof body.password !== 'string') {
    return json({ error: 'invalid_request' }, 400);
  }
  /* 「ユーザーが存在しない」と「パスワードが違う」を区別して返すと、ログイン画面
   * だけで社員IDの存在を総当たりで調べられてしまう（コードレビュー指摘8）。
   * この2つは同じエラー・同じステータスコードに統一する。
   * （「まだパスワードが未設定」はこれとは別に区別して返す：初めてログインしようと
   * した新入社員への正しい案内のために必要な情報であり、分けて返しても
   * 実害がない＝管理者発行のトークンが無ければどのみちログインできないため。） */
  var user = await env.DB.prepare('SELECT id, passwordHash, passwordSalt FROM users WHERE id = ?').bind(body.userId).first();
  if (user && !user.passwordHash) return json({ error: 'no_password_set' }, 400);
  if (!user) return json({ error: 'invalid_credentials' }, 401);
  var ok = await verifyPassword(body.password, user.passwordSalt, user.passwordHash);
  if (!ok) return json({ error: 'invalid_credentials' }, 401);
  var cookie = await makeSessionCookie(env, user.id);
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': cookie }
  });
}

function handleLogout() {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': clearSessionCookie() }
  });
}

/* ---- Googleカレンダー連携（OAuth 2.0） ----
 * Googleはユーザー名・パスワードでのAPI連携を提供していない（廃止済み）ため、
 * 「Googleでログイン」の同意画面を経由するOAuth 2.0 フローで実装する。
 * 各従業員のGoogleパスワードはこのアプリに一切入力・保存されない。
 *
 * 利用には事前に、Google Cloud Consoleで発行した下記2つの値を
 * Cloudflare Workersのシークレットとして登録しておく必要がある:
 *   wrangler secret put GOOGLE_CLIENT_ID
 *   wrangler secret put GOOGLE_CLIENT_SECRET
 * また、OAuthクライアントの「承認済みのリダイレクトURI」に、
 * このWorkerのドメイン + "/api/auth/google/callback" を登録しておくこと。
 */
/* calendar.events: 予定の閲覧に加えて作成・更新・削除も行えるようにする
 * （ポータル内の予定を、作成者本人の実際のGoogleカレンダーにも反映するため）。
 * すでに calendar.readonly のみで連携済みのユーザーは、この権限が有効になる前に
 * 一度「連携する」からやり直して同意し直す必要がある（旧トークンのままでは
 * 書き込み系APIが権限不足で失敗するだけで、閲覧は従来どおり動作する）。 */
const GOOGLE_OAUTH_SCOPE = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/userinfo.email';
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_STATE_MAX_AGE_MS = 10 * 60 * 1000; // 10分（やり直し促進・CSRF対策）

/* 連携アプリ（OAuthクライアント）は2つまで持てる。
 *   1つ目：GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET（前から使っている物）
 *   2つ目：GOOGLE_CLIENT_ID_2 / GOOGLE_CLIENT_SECRET_2（入っていれば、新しくつなぐ人はこちらを使う）
 * 2つ目でつないだ人の refresh_token は先頭に "c2:" を付けて保存し、鍵の更新の時に
 * 同じ連携アプリの鍵で更新する（1つ目でつないだ人は、つなぎ直さずにそのまま使える）。 */
var GOOGLE_RT_PREFIX_2 = 'c2:';
function googleClientFor(env, which) {
  if (which === 2) return { which: 2, id: env.GOOGLE_CLIENT_ID_2, secret: env.GOOGLE_CLIENT_SECRET_2 };
  return { which: 1, id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET };
}
function googleClientForNewConnection(env) {
  return (env.GOOGLE_CLIENT_ID_2 && env.GOOGLE_CLIENT_SECRET_2) ? googleClientFor(env, 2) : googleClientFor(env, 1);
}
function googleClientForRefreshToken(env, storedToken) {
  var t = String(storedToken || '');
  if (t.indexOf(GOOGLE_RT_PREFIX_2) === 0) return { client: googleClientFor(env, 2), token: t.slice(GOOGLE_RT_PREFIX_2.length) };
  return { client: googleClientFor(env, 1), token: t };
}

function googleRedirectUri(request) {
  var url = new URL(request.url);
  return url.origin + '/api/auth/google/callback';
}

async function handleGoogleAuthStart(request, env, userId) {
  var startClient = googleClientForNewConnection(env);
  if (!startClient.id) {
    return new Response(
      'Googleカレンダー連携が未設定です。管理者がGoogle Cloud ConsoleでOAuthクライアントを発行し、' +
      'GOOGLE_CLIENT_ID・GOOGLE_CLIENT_SECRETを設定する必要があります。',
      { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
    );
  }
  /* どちらの連携アプリで始めたかも state に入れて署名する（戻りで同じアプリの鍵を使うため） */
  var statePayload = userId + '|' + String(Date.now()) + '|c' + startClient.which;
  var sig = await hmacSign(statePayload, env.SESSION_SECRET);
  var state = statePayload + '.' + sig;
  var params = new URLSearchParams({
    client_id: startClient.id,
    redirect_uri: googleRedirectUri(request),
    response_type: 'code',
    scope: GOOGLE_OAUTH_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: state
  });
  return Response.redirect(GOOGLE_AUTH_ENDPOINT + '?' + params.toString(), 302);
}

async function handleGoogleAuthCallback(request, env) {
  var url = new URL(request.url);
  var portalUrl = url.origin + '/';
  var code = url.searchParams.get('code');
  var state = url.searchParams.get('state');

  if (url.searchParams.get('error') || !code || !state) {
    return Response.redirect(portalUrl + '?google=error', 302);
  }

  var stateParts = state.split('.');
  if (stateParts.length !== 2) return Response.redirect(portalUrl + '?google=error', 302);
  var statePayload = stateParts[0], stateSig = stateParts[1];
  var expectedSig = await hmacSign(statePayload, env.SESSION_SECRET);
  if (expectedSig !== stateSig) return Response.redirect(portalUrl + '?google=error', 302);
  /* 形：userId|時刻|c1 または c2（前の形の userId|時刻 は1つ目の連携アプリ） */
  var stateFields = statePayload.split('|');
  if (stateFields.length !== 2 && stateFields.length !== 3) return Response.redirect(portalUrl + '?google=error', 302);
  var userId = stateFields[0];
  var ts = Number(stateFields[1]);
  var cbClient = googleClientFor(env, stateFields[2] === 'c2' ? 2 : 1);
  if (!userId || isNaN(ts) || (Date.now() - ts) > GOOGLE_STATE_MAX_AGE_MS || !cbClient.id || !cbClient.secret) {
    return Response.redirect(portalUrl + '?google=error', 302);
  }

  var tokenRes;
  try {
    tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: code,
        client_id: cbClient.id,
        client_secret: cbClient.secret,
        redirect_uri: googleRedirectUri(request),
        grant_type: 'authorization_code'
      }).toString()
    });
  } catch (e) {
    return Response.redirect(portalUrl + '?google=error', 302);
  }
  if (!tokenRes.ok) return Response.redirect(portalUrl + '?google=error', 302);
  var tokenData = await tokenRes.json();
  if (!tokenData.access_token) return Response.redirect(portalUrl + '?google=error', 302);

  var googleEmail = '';
  try {
    var profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: 'Bearer ' + tokenData.access_token }
    });
    if (profileRes.ok) {
      var profile = await profileRes.json();
      googleEmail = profile.email || '';
    }
  } catch (e) { /* 取得できなくても連携自体は続行する */ }

  var expiry = Date.now() + (Number(tokenData.expires_in || 3600) * 1000);
  var now = new Date().toISOString();

  /* refresh_tokenはユーザーが初めて同意した時にしか返ってこないため、
   * 再連携などで返ってこなかった場合は既存の値を保持する。 */
  if (tokenData.refresh_token) {
    await env.DB.prepare(
      'UPDATE users SET googleAccessToken = ?, googleRefreshToken = ?, googleTokenExpiry = ?, googleEmail = ?, googleConnectedAt = ? WHERE id = ?'
    ).bind(tokenData.access_token, (cbClient.which === 2 ? GOOGLE_RT_PREFIX_2 : '') + tokenData.refresh_token, expiry, googleEmail, now, userId).run();
  } else {
    await env.DB.prepare(
      'UPDATE users SET googleAccessToken = ?, googleTokenExpiry = ?, googleEmail = ?, googleConnectedAt = ? WHERE id = ?'
    ).bind(tokenData.access_token, expiry, googleEmail, now, userId).run();
  }

  return Response.redirect(portalUrl + '?google=connected', 302);
}

/* アクセストークンの有効期限が近い／切れている場合はrefresh_tokenで更新する。
 * 連携されていない、またはrefresh_tokenが無い場合は null を返す。 */
async function getValidGoogleAccessToken(env, user) {
  if (!user || !user.googleRefreshToken) return null;
  if (user.googleAccessToken && user.googleTokenExpiry && Number(user.googleTokenExpiry) > Date.now() + 60000) {
    return user.googleAccessToken;
  }
  var rtInfo = googleClientForRefreshToken(env, user.googleRefreshToken);
  if (!rtInfo.client.id || !rtInfo.client.secret || !rtInfo.token) return null;
  /* res.json()の解析自体もtryの中に含める（コードレビュー「エラー処理」指摘：
   * 以前はfetch呼び出しだけがtryで囲われており、Googleから想定外の本文
   * （JSONでないエラーページ等）が返るとres.json()が外側で例外を投げ、
   * ここを呼び出した側に無防備に伝播していた）。 */
  var data;
  try {
    var res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: rtInfo.client.id,
        client_secret: rtInfo.client.secret,
        refresh_token: rtInfo.token,
        grant_type: 'refresh_token'
      }).toString()
    });
    if (!res.ok) return null;
    data = await res.json();
  } catch (e) { return null; }
  if (!data.access_token) return null;
  var expiry = Date.now() + (Number(data.expires_in || 3600) * 1000);
  await env.DB.prepare('UPDATE users SET googleAccessToken = ?, googleTokenExpiry = ? WHERE id = ?')
    .bind(data.access_token, expiry, user.id).run();
  return data.access_token;
}

async function insertProperty(env, id, data) {
  var now = new Date().toISOString();
  var cols = ['id'].concat(PROPERTY_FIELDS, ['createdAt', 'updatedAt']);
  var vals = [id].concat(PROPERTY_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [now, now]);
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    'INSERT INTO properties (' + cols.join(', ') + ') VALUES (' + placeholders + ')'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function updateProperty(env, id, data) {
  var now = new Date().toISOString();
  var setCols = PROPERTY_FIELDS.concat(['updatedAt']);
  var setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  var vals = PROPERTY_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }).concat([now, id]);
  var stmt = env.DB.prepare(
    'UPDATE properties SET ' + setSql + ' WHERE id = ?'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function insertProgressRecord(env, id, data) {
  var now = new Date().toISOString();
  var cols = ['id'].concat(PROGRESS_FIELDS, ['createdAt', 'updatedAt']);
  var vals = [id].concat(PROGRESS_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [now, now]);
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    'INSERT INTO progress_records (' + cols.join(', ') + ') VALUES (' + placeholders + ')'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function updateProgressRecord(env, id, data) {
  var now = new Date().toISOString();
  var setCols = PROGRESS_FIELDS.concat(['updatedAt']);
  var setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  var vals = PROGRESS_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }).concat([now, id]);
  var stmt = env.DB.prepare(
    'UPDATE progress_records SET ' + setSql + ' WHERE id = ?'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function upsertProgressBankExt(env, id, data) {
  var now = new Date().toISOString();
  var cols = ['id'].concat(BANK_EXT_FIELDS, ['updatedAt']);
  var vals = [id].concat(BANK_EXT_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [now]);
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var updateSet = BANK_EXT_FIELDS.map(function (c) { return c + ' = excluded.' + c; }).join(', ') + ', updatedAt = excluded.updatedAt';
  var stmt = env.DB.prepare(
    'INSERT INTO progress_bank_ext (' + cols.join(', ') + ') VALUES (' + placeholders + ') ' +
    'ON CONFLICT(id) DO UPDATE SET ' + updateSet
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function nextPropertyNo(env) {
  var result = await env.DB.prepare('SELECT propertyNo FROM properties2').all();
  var rows = result.results || [];
  var max = 0;
  rows.forEach(function (r) {
    var n = parseInt(r.propertyNo, 10);
    if (!isNaN(n) && n > max) max = n;
  });
  var next = max + 1;
  var s = String(next);
  while (s.length < 5) s = '0' + s;
  return s;
}

async function insertProperty2(env, id, data) {
  var now = new Date().toISOString();
  var propertyNo = await nextPropertyNo(env);
  var status = data.status || '販売開始前';
  var cols = ['id', 'propertyNo', 'status'].concat(PROPERTY2_FIELDS, ['createdAt', 'updatedAt']);
  var vals = [id, propertyNo, status].concat(PROPERTY2_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [now, now]);
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    'INSERT INTO properties2 (' + cols.join(', ') + ') VALUES (' + placeholders + ')'
  );
  await stmt.bind.apply(stmt, vals).run();
  return { now: now, propertyNo: propertyNo };
}

async function updateProperty2(env, id, data) {
  var now = new Date().toISOString();
  var setCols = ['status'].concat(PROPERTY2_FIELDS, ['updatedAt']);
  var setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  var vals = [data.status === undefined ? null : data.status].concat(PROPERTY2_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [now, id]);
  var stmt = env.DB.prepare(
    'UPDATE properties2 SET ' + setSql + ' WHERE id = ?'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function setProperty2Status(env, id, status) {
  var now = new Date().toISOString();
  var stmt = env.DB.prepare('UPDATE properties2 SET status = ?, updatedAt = ? WHERE id = ?');
  await stmt.bind(status, now, id).run();
  return now;
}

/* 販売開始日を過ぎた「販売開始前」の物件を「販売中」へ自動でステータス変更する。
 * 販売開始日が未入力の物件は対象外（手動変更のまま）。一覧取得のたびに実行する。 */
async function autoAdvanceProperty2Statuses(env) {
  var now = new Date().toISOString();
  var today = now.slice(0, 10); // YYYY-MM-DD
  var stmt = env.DB.prepare(
    "UPDATE properties2 SET status = '販売中', updatedAt = ? " +
    "WHERE status = '販売開始前' AND saleStartDate IS NOT NULL AND saleStartDate != '' AND saleStartDate <= ?"
  );
  await stmt.bind(now, today).run();
}

async function insertDeal(env, id, data) {
  var now = new Date().toISOString();
  var cols = ['id', 'property2Id'].concat(DEAL_FIELDS, ['createdAt', 'updatedAt']);
  var vals = [id, data.property2Id || null].concat(DEAL_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [now, now]);
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    'INSERT INTO deals2 (' + cols.join(', ') + ') VALUES (' + placeholders + ')'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function updateDeal(env, id, data) {
  var now = new Date().toISOString();
  var setCols = DEAL_FIELDS.concat(['updatedAt']);
  var setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  var vals = DEAL_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }).concat([now, id]);
  var stmt = env.DB.prepare(
    'UPDATE deals2 SET ' + setSql + ' WHERE id = ?'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

/* PT_DEAL_GROUP_FIELDS（詳細項目）だけを data から拾ってJSON文字列化する。
 * 未入力のキーは省いて構わない（取得側は欠けたキーを '-' や空欄として扱う）。 */
function buildPtDataJson(data) {
  var obj = {};
  PT_DEAL_GROUP_FIELDS.forEach(function (f) {
    if (data[f] !== undefined) obj[f] = data[f];
  });
  return JSON.stringify(obj);
}

/* progress_table_deals の1行を、dataJson を展開したフラットなオブジェクトへ変換する。
 * PT_DEAL_BASE_FIELDS（実列）はそのまま、PT_DEAL_GROUP_FIELDS（dataJson内）は
 * トップレベルのプロパティとして展開するので、フロント側は列がJSON化されている
 * ことを意識せず、常にフラットなオブジェクトとして扱える。 */
function expandPtRow(row) {
  var out = Object.assign({}, row);
  var parsed = {};
  if (row && row.dataJson) {
    try { parsed = JSON.parse(row.dataJson) || {}; } catch (e) { parsed = {}; }
  }
  delete out.dataJson;
  PT_DEAL_GROUP_FIELDS.forEach(function (f) {
    out[f] = parsed[f] !== undefined ? parsed[f] : null;
  });
  return out;
}

async function insertPtDeal(env, id, data) {
  var now = new Date().toISOString();
  var cols = ['id'].concat(PT_DEAL_BASE_FIELDS, ['dataJson', 'createdAt', 'updatedAt']);
  var vals = [id].concat(PT_DEAL_BASE_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [buildPtDataJson(data), now, now]);
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    'INSERT INTO progress_table_deals (' + cols.join(', ') + ') VALUES (' + placeholders + ')'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function updatePtDeal(env, id, data) {
  var now = new Date().toISOString();
  var setCols = PT_DEAL_BASE_FIELDS.concat(['dataJson', 'updatedAt']);
  var setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  var vals = PT_DEAL_BASE_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }).concat([buildPtDataJson(data), now, id]);
  var stmt = env.DB.prepare(
    'UPDATE progress_table_deals SET ' + setSql + ' WHERE id = ?'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function insertVacancy(env, id, data) {
  var now = new Date().toISOString();
  var cols = ['id'].concat(VACANCY_FIELDS, ['createdAt', 'updatedAt']);
  var vals = [id].concat(VACANCY_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [now, now]);
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    'INSERT INTO vacancy_listings (' + cols.join(', ') + ') VALUES (' + placeholders + ')'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function updateVacancy(env, id, data) {
  var now = new Date().toISOString();
  var setCols = VACANCY_FIELDS.concat(['updatedAt']);
  var setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  var vals = VACANCY_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }).concat([now, id]);
  var stmt = env.DB.prepare(
    'UPDATE vacancy_listings SET ' + setSql + ' WHERE id = ?'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

async function nextCustomerNo(env) {
  var result = await env.DB.prepare('SELECT customerNo FROM customers').all();
  var rows = result.results || [];
  var max = 0;
  rows.forEach(function (r) {
    var n = parseInt(r.customerNo, 10);
    if (!isNaN(n) && n > max) max = n;
  });
  var next = max + 1;
  var s = String(next);
  while (s.length < 5) s = '0' + s;
  return s;
}

function safeJsonArray(v) {
  if (!v) return '[]';
  try {
    var parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return JSON.stringify(Array.isArray(parsed) ? parsed : []);
  } catch (e) {
    return '[]';
  }
}

function parseCustomerRow(r) {
  try { r.propertyLoans = r.propertyLoans ? JSON.parse(r.propertyLoans) : []; } catch (e) { r.propertyLoans = []; }
  try { r.otherLoans = r.otherLoans ? JSON.parse(r.otherLoans) : []; } catch (e) { r.otherLoans = []; }
  return r;
}

async function insertCustomer(env, id, data) {
  var now = new Date().toISOString();
  var customerNo = await nextCustomerNo(env);
  var cols = ['id', 'customerNo', 'name'].concat(CUSTOMER_FIELDS, ['propertyLoans', 'otherLoans', 'createdAt', 'updatedAt']);
  var vals = [id, customerNo, data.name || null].concat(CUSTOMER_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [safeJsonArray(data.propertyLoans), safeJsonArray(data.otherLoans), now, now]);
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    'INSERT INTO customers (' + cols.join(', ') + ') VALUES (' + placeholders + ')'
  );
  await stmt.bind.apply(stmt, vals).run();
  return { now: now, customerNo: customerNo };
}

async function updateCustomer(env, id, data) {
  var now = new Date().toISOString();
  var setCols = ['name'].concat(CUSTOMER_FIELDS, ['propertyLoans', 'otherLoans', 'updatedAt']);
  var setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  var vals = [data.name === undefined ? null : data.name].concat(CUSTOMER_FIELDS.map(function (f) {
    return data[f] === undefined ? null : data[f];
  }), [safeJsonArray(data.propertyLoans), safeJsonArray(data.otherLoans), now, id]);
  var stmt = env.DB.prepare(
    'UPDATE customers SET ' + setSql + ' WHERE id = ?'
  );
  await stmt.bind.apply(stmt, vals).run();
  return now;
}

/* ---- ポータル内の予定（複数人参加OK）----
 * 作成者本人がGoogleカレンダーと連携済み（かつ書き込み権限に同意済み）の場合は、
 * 作成者本人の実際のGoogleカレンダーにも同じ予定を反映する。他の参加者には、
 * 本人たちがこのポータルと連携しているかに関わらず、Google側の仕組みで
 * 参加者のメールアドレス宛にカレンダー招待が送られる。
 * 連携していない、または書き込み権限が無い場合はポータル内のみに保存される。 */

function parsePortalEventRow(r) {
  var participants;
  try { participants = JSON.parse(r.participantsJson || '[]'); } catch (e) { participants = []; }
  if (!Array.isArray(participants)) participants = [];
  var out = {};
  for (var k in r) { out[k] = r[k]; }
  out.participants = participants;
  out.allDay = !!r.allDay;
  out.isPrivate = !!r.isPrivate;
  out.googleSynced = !!r.googleEventId;
  /* 施設の予約（facilityIdsJson）。列が無い古いDBや壊れたJSONは「施設なし」扱い。 */
  var facIds;
  try { facIds = JSON.parse(r.facilityIdsJson || '[]'); } catch (e) { facIds = []; }
  out.facilityIds = Array.isArray(facIds) ? facIds.filter(function (f) { return typeof f === 'string' && f; }) : [];
  delete out.facilityIdsJson;
  return out;
}

/* ---- 予定のコメント・添付・いいね（2026-12-16 サイボウズで使われていた機能を取り込み） ----
 * 半年分の予定4,858件のうち、いいね40件（15人）・添付26件（5人）・コメント25件（7人）が使われていた。 */
var socialSchemaReady = false;
async function ensureSocialSchema(env) {
  if (socialSchemaReady) return;
  try {
    await env.DB.batch([
      env.DB.prepare('CREATE TABLE IF NOT EXISTS event_comments (id TEXT PRIMARY KEY, eventId TEXT NOT NULL, authorId TEXT, authorName TEXT, body TEXT NOT NULL, createdAt TEXT NOT NULL)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_event_comments_event ON event_comments(eventId)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS event_files (id TEXT PRIMARY KEY, eventId TEXT NOT NULL, fileName TEXT, size INTEGER, contentType TEXT, uploadedBy TEXT, uploadedByName TEXT, createdAt TEXT NOT NULL)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_event_files_event ON event_files(eventId)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS likes (targetType TEXT NOT NULL, targetId TEXT NOT NULL, userId TEXT NOT NULL, createdAt TEXT NOT NULL, PRIMARY KEY (targetType, targetId, userId))')
    ]);
  } catch (e) { /* 同時に別の処理が作った等 */ }
  try { await env.DB.prepare('SELECT targetId FROM likes LIMIT 1').first(); } catch (e) { return; }
  socialSchemaReady = true;
}
/* その予定の中身（コメント・添付・いいね）を見てよいか。予定の一覧と同じ基準：
 * 作った人・参加者はいつでも。それ以外は非公開でない予定だけ。 */
async function loadVisibleEvent(env, eventId, authedUserId) {
  var row = await env.DB.prepare('SELECT * FROM portal_events WHERE id = ?').bind(eventId).first();
  if (!row) return null;
  var ev = parsePortalEventRow(row);
  var involved = ev.creatorId === authedUserId || ev.participants.some(function (p) { return p.id === authedUserId; });
  if (!involved && (ev.isPrivate || isRememberedPrivateGid(ev.creatorId, ev.googleEventId))) return null;
  return ev;
}
/* 予定を消した時に、その予定のコメント・添付（R2の実体も）・いいねを片づける */
async function cleanupEventSocial(env, eventIds) {
  try {
    await ensureSocialSchema(env);
    for (var i = 0; i < eventIds.length; i++) {
      var files = await env.DB.prepare('SELECT id FROM event_files WHERE eventId = ?').bind(eventIds[i]).all();
      for (var j = 0; j < (files.results || []).length; j++) {
        try { await env.MYOSOKU_BUCKET.delete('eventfile/' + files.results[j].id); } catch (e) { /* 実体が消せなくても続ける */ }
      }
      await env.DB.batch([
        env.DB.prepare('DELETE FROM event_files WHERE eventId = ?').bind(eventIds[i]),
        env.DB.prepare('DELETE FROM event_comments WHERE eventId = ?').bind(eventIds[i]),
        env.DB.prepare("DELETE FROM likes WHERE targetType = 'event' AND targetId = ?").bind(eventIds[i])
      ]);
    }
  } catch (e) { /* 片づけの失敗は予定の削除に影響させない */ }
}
async function likeSummary(env, targetType, targetId, authedUserId) {
  var rows = await env.DB.prepare('SELECT l.userId, u.name FROM likes l LEFT JOIN users u ON u.id = l.userId WHERE l.targetType = ? AND l.targetId = ? ORDER BY l.createdAt').bind(targetType, targetId).all();
  var list = rows.results || [];
  return { count: list.length, mine: list.some(function (r) { return r.userId === authedUserId; }), names: list.map(function (r) { return r.name || ''; }) };
}

/* ---- 掲示板とユーザー名簿（2026-12-16 サイボウズから取り込み） ----
 * 本番のD1へこちらから表や列を足せないため、初めて使う時にWorker自身が足す
 * （facilities と同じ考え方。既にあれば何もしない）。 */
var bulletinSchemaReady = false;
async function ensureBulletinSchema(env) {
  if (bulletinSchemaReady) return;
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS bulletins (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, category TEXT, authorId TEXT, authorName TEXT, filesJson TEXT, createdAt TEXT, updatedAt TEXT, source TEXT)').run();
  } catch (e) { /* 同時に別の処理が作った等 */ }
  try { await env.DB.prepare('SELECT id FROM bulletins LIMIT 1').first(); } catch (e) { return; }
  bulletinSchemaReady = true;
}
var phoneColumnReady = false;
async function ensurePhoneColumn(env) {
  if (phoneColumnReady) return;
  try {
    await env.DB.prepare('SELECT phone FROM users LIMIT 1').first();
  } catch (e) {
    try { await env.DB.prepare('ALTER TABLE users ADD COLUMN phone TEXT').run(); } catch (e2) { /* 同時に別の処理が足した等 */ }
    try { await env.DB.prepare('SELECT phone FROM users LIMIT 1').first(); } catch (e3) { return; }
  }
  /* 会社のメール（名簿に出す物。ログインやGoogle連携の email とは別） */
  try {
    await env.DB.prepare('SELECT workEmail FROM users LIMIT 1').first();
  } catch (e) {
    try { await env.DB.prepare('ALTER TABLE users ADD COLUMN workEmail TEXT').run(); } catch (e2) { /* 同時に別の処理が足した等 */ }
    try { await env.DB.prepare('SELECT workEmail FROM users LIMIT 1').first(); } catch (e3) { return; }
  }
  phoneColumnReady = true;
}
/* サイボウズの掲示板と同じカテゴリ */
var BULLETIN_CATEGORIES = ['全体', '全社', '役員', '営業部', '業務部', '流通課', '人事総務課', '契約管理課', '営業推進課', '賃貸管理課', '財務部', '財務課', '経理課', '情報管理部', '保険事業部', 'ファミライフ'];
var BULLETIN_FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/* 掲示に付ける添付を確かめる（Codex指摘：他人の添付IDを自分の掲示に付けて開けてしまう穴）。
 * 認めるのは「自分が上げた物」と「この掲示に元から付いている物」だけ。名前・大きさはR2の記録から取る。 */
async function verifyBulletinFiles(env, raw, authedUserId, keepIds) {
  if (!Array.isArray(raw)) return { files: [] };
  if (raw.length > 20) return { error: 'too_many_files' };
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var f = raw[i];
    if (!f || typeof f.id !== 'string' || !BULLETIN_FILE_ID_RE.test(f.id)) return { error: 'invalid_file' };
    if (out.some(function (o) { return o.id === f.id; })) continue;
    var head = await env.MYOSOKU_BUCKET.head('bulletin/' + f.id);
    if (!head) return { error: 'invalid_file' };
    var by = head.customMetadata && head.customMetadata.uploadedBy;
    if (by !== authedUserId && keepIds.indexOf(f.id) === -1) return { error: 'invalid_file' };
    out.push({
      id: f.id,
      name: String((head.customMetadata && head.customMetadata.fileName) || 'ファイル').slice(0, 200),
      size: head.size || 0,
      contentType: String((head.httpMetadata && head.httpMetadata.contentType) || '').slice(0, 120)
    });
  }
  return { files: out };
}
/* その添付を使っている掲示があるか。LIKE は候補を絞るだけで、最後は添付の id の完全一致で確かめる
 * （Codex指摘：ファイル名に他人の添付IDを入れると部分一致で通ってしまう）。 */
async function bulletinFileInUse(env, fileId) {
  var rows = await env.DB.prepare('SELECT filesJson FROM bulletins WHERE filesJson LIKE ?').bind('%' + fileId + '%').all();
  return (rows.results || []).some(function (r) { return bulletinFileIds(r.filesJson).indexOf(fileId) !== -1; });
}
/* 掲示から外れた添付の実体を消す（ほかの掲示がまだ使っていれば残す） */
async function removeUnusedBulletinFiles(env, ids) {
  for (var i = 0; i < ids.length; i++) {
    try {
      if (!(await bulletinFileInUse(env, ids[i]))) await env.MYOSOKU_BUCKET.delete('bulletin/' + ids[i]);
    } catch (e) { /* 消せなくても掲示の操作は止めない */ }
  }
}
function bulletinFileIds(filesJson) {
  try { var a = JSON.parse(filesJson || '[]'); return Array.isArray(a) ? a.map(function (f) { return f && f.id; }).filter(Boolean) : []; } catch (e) { return []; }
}
function parseBulletinRow(r) {
  var files;
  try { files = JSON.parse(r.filesJson || '[]'); } catch (e) { files = []; }
  var out = Object.assign({}, r);
  out.files = Array.isArray(files) ? files : [];
  delete out.filesJson;
  return out;
}

/* ---- 施設（会議室など）の予約 ----
 * 本番のD1へこちらから表や列を足せないため、初めて使う時にWorker自身が足す
 * （migration_052 と同じ中身。既にあれば何もしない。ensureStepLogColumn と同じ考え方）。 */
var facilitySchemaReady = false;
/* 2026-12-17 予定の表を探す時に丸ごと読まないための索引（作成者・Googleの予定番号・繰り返し）。
 * eventDate の索引は migration_014 にある。IF NOT EXISTS なので2回目からは何もしない。 */
var portalEventIndexesReady = false;
async function ensurePortalEventIndexes(env) {
  if (portalEventIndexesReady) return;
  try {
    await env.DB.batch([
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_portal_events_date ON portal_events(eventDate)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_portal_events_creator_date ON portal_events(creatorId, eventDate)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_portal_events_google ON portal_events(googleEventId)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_portal_events_series ON portal_events(seriesId)')
    ]);
    portalEventIndexesReady = true;
  } catch (e) { /* 索引が作れなくても動きは変わらない（遅いだけ） */ }
}

var googleEventTagSchemaReady = false;
async function ensureGoogleEventTagSchema(env) {
  if (googleEventTagSchemaReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS google_event_tags (ownerId TEXT NOT NULL, googleEventId TEXT NOT NULL, tag TEXT NOT NULL, updatedBy TEXT, updatedAt TEXT, PRIMARY KEY (ownerId, googleEventId))').run();
  googleEventTagSchemaReady = true;
}

async function ensureFacilitySchema(env) {
  if (facilitySchemaReady) return;
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS facilities (id TEXT PRIMARY KEY, name TEXT NOT NULL, sortOrder INTEGER NOT NULL DEFAULT 0, createdAt TEXT)').run();
  } catch (e) { /* 同時に別の処理が作った等 */ }
  try {
    await env.DB.prepare('SELECT facilityIdsJson FROM portal_events LIMIT 1').first();
  } catch (e) {
    try { await env.DB.prepare('ALTER TABLE portal_events ADD COLUMN facilityIdsJson TEXT').run(); } catch (e2) { /* 同時に別の処理が足した等 */ }
  }
  /* 2026-12-11 サイボウズと同じ施設（ソファ席・会議室）を、最初の1回だけ入れる（おでんの指示）。
   * 印の行（app_flags）で1回きりにするので、管理者が後で消したり名前を変えたりしても戻らない。
   * 同時に走っても INSERT OR IGNORE の changes で1つの処理だけが入れる。 */
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_flags (key TEXT PRIMARY KEY, value TEXT)').run();
    var seedNow = new Date().toISOString();
    var seedFlag = await env.DB.prepare("INSERT OR IGNORE INTO app_flags (key, value) VALUES ('facility_seed_20261211', ?)").bind(seedNow).run();
    if (seedFlag && seedFlag.meta && seedFlag.meta.changes === 1) {
      var seedCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM facilities').first();
      var seedBase = (seedCount && seedCount.n) || 0;
      var seedNames = ['ソファ席', '会議室'];
      var seedStmts = [];
      for (var si = 0; si < seedNames.length; si++) {
        var dup = await env.DB.prepare('SELECT id FROM facilities WHERE name = ?').bind(seedNames[si]).first();
        if (dup) continue;
        seedStmts.push(env.DB.prepare('INSERT INTO facilities (id, name, sortOrder, createdAt) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), seedNames[si], seedBase + si, seedNow));
      }
      if (seedStmts.length) await env.DB.batch(seedStmts);
    }
  } catch (e) { /* 入れられなくても施設の画面は動く（管理者が手で足せる） */ }
  facilitySchemaReady = true;
}

async function listFacilities(env) {
  var res = await env.DB.prepare('SELECT id, name, sortOrder, createdAt FROM facilities ORDER BY sortOrder, createdAt, name').all();
  return res.results || [];
}

/* "HH:MM" → 分。読めなければ null。 */
function hhmmToMinutes(t) {
  var m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

/* 予定が一日のうちどこを使うか [開始分, 終了分)。終日・時刻なしは一日中。
 * 終了が無い・開始以前なら開始の1時間後まで（日をまたぐ分は24:00で切る）。 */
function portalEventMinuteRange(allDay, startTime, endTime) {
  var s = allDay ? null : hhmmToMinutes(startTime);
  if (s === null) return [0, 1440];
  var e = hhmmToMinutes(endTime);
  if (e === null || e <= s) e = Math.min(1440, s + 60);
  return [s, e];
}

/* 同じ日・同じ施設・時間が重なる他の予定を探す。
 * dates：保存しようとしている全日付、excludeIds：自分自身（編集中の予定）。
 * 件名は見せてよい時だけ（非公開で関係者でなければ「予定あり」）。 */
/* 2026-12-11 施設の重なりを、書き込みと同じ1つのSQLの中で確かめるための式（同時に2人が予約しても片方だけ通す）。
 * D1は書き込みを1件ずつ順に処理するので、「重なる予定が無い時だけ INSERT／UPDATE する」1文にすれば、
 * 確かめてから書くまでの間に他の予約が割り込めない。時刻の読み方は portalEventMinuteRange と同じ。 */
function facilityMinuteSql(col) {
  return "(CAST(substr(" + col + ", 1, instr(" + col + ", ':') - 1) AS INTEGER) * 60 + CAST(substr(" + col + ", instr(" + col + ", ':') + 1, 2) AS INTEGER))";
}
function facilityConflictExistsSql() {
  var noStart = "(p.allDay = 1 OR instr(COALESCE(p.startTime, ''), ':') = 0)";
  var st = "(CASE WHEN " + noStart + " THEN 0 ELSE " + facilityMinuteSql('p.startTime') + " END)";
  var en = "(CASE WHEN " + noStart + " THEN 1440" +
    " WHEN instr(COALESCE(p.endTime, ''), ':') = 0 OR " + facilityMinuteSql('p.endTime') + " <= " + facilityMinuteSql('p.startTime') +
    " THEN MIN(1440, " + facilityMinuteSql('p.startTime') + " + 60) ELSE " + facilityMinuteSql('p.endTime') + " END)";
  return "EXISTS (SELECT 1 FROM portal_events p, json_each(CASE WHEN json_valid(p.facilityIdsJson) THEN p.facilityIdsJson ELSE '[]' END) j" +
    " WHERE p.eventDate = ? AND p.id != ? AND j.value IN (SELECT value FROM json_each(?)) AND " + st + " < ? AND ? < " + en + ")";
}
/* 上の式に渡す値（日付・自分のid・施設の並び・自分の開始分・自分の終了分） */
function facilityConflictBinds(eventDate, selfId, facilityIds, allDay, startTime, endTime) {
  var r = portalEventMinuteRange(allDay, startTime, endTime);
  return [eventDate, selfId || '', JSON.stringify(facilityIds), r[1], r[0]];
}
async function findFacilityConflicts(env, opts) {
  var facilityIds = opts.facilityIds || [];
  if (!facilityIds.length || !opts.dates || !opts.dates.length) return [];
  var sorted = opts.dates.slice().sort();
  var res = await env.DB.prepare(
    "SELECT * FROM portal_events WHERE eventDate >= ? AND eventDate <= ? AND facilityIdsJson IS NOT NULL AND facilityIdsJson != '[]' AND facilityIdsJson != ''"
  ).bind(sorted[0], sorted[sorted.length - 1]).all();
  var dateSet = {};
  opts.dates.forEach(function (d) { dateSet[d] = true; });
  var range = portalEventMinuteRange(opts.allDay, opts.startTime, opts.endTime);
  var facs = await listFacilities(env);
  var facName = {};
  facs.forEach(function (f) { facName[f.id] = f.name; });
  var out = [];
  (res.results || []).map(parsePortalEventRow).forEach(function (ev) {
    if (!dateSet[ev.eventDate]) return;
    if ((opts.excludeIds || []).indexOf(ev.id) !== -1) return;
    var r2 = portalEventMinuteRange(ev.allDay, ev.startTime, ev.endTime);
    if (!(range[0] < r2[1] && r2[0] < range[1])) return;
    var shared = ev.facilityIds.filter(function (f) { return facilityIds.indexOf(f) !== -1; });
    if (!shared.length) return;
    var involved = ev.creatorId === opts.viewerId || ev.participants.some(function (p) { return p.id === opts.viewerId; });
    var hidden = !involved && (ev.isPrivate || isRememberedPrivateGid(ev.creatorId, ev.googleEventId));
    shared.forEach(function (fid) {
      out.push({
        facilityId: fid, facilityName: facName[fid] || '', eventId: ev.id, eventDate: ev.eventDate,
        allDay: ev.allDay || !ev.startTime, startTime: ev.allDay ? null : (ev.startTime || null), endTime: ev.allDay ? null : (ev.endTime || null),
        creatorName: ev.creatorName || '', title: hidden ? '予定あり' : (ev.title || '')
      });
    });
  });
  return out.slice(0, 20);
}

/* 送られてきた施設IDのうち、実在する物だけを残す（重複も除く）。 */
async function cleanFacilityIds(env, raw) {
  if (!Array.isArray(raw) || !raw.length) return [];
  var facs = await listFacilities(env);
  var ok = {};
  facs.forEach(function (f) { ok[f.id] = true; });
  return raw.filter(function (f, i, arr) { return typeof f === 'string' && ok[f] && arr.indexOf(f) === i; });
}

async function lookupUserEmails(env, ids) {
  var uniqueIds = ids.filter(Boolean).filter(function (v, i, arr) { return arr.indexOf(v) === i; });
  if (!uniqueIds.length) return [];
  var placeholders = uniqueIds.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    "SELECT email FROM users WHERE id IN (" + placeholders + ") AND email IS NOT NULL AND email != ''"
  );
  var result = await stmt.bind.apply(stmt, uniqueIds).all();
  return (result.results || []).map(function (r) { return r.email; }).filter(Boolean);
}

/* 開始/終了時刻が無い場合のフォールバック：終了時刻未入力なら開始時刻の1時間後にする。 */
function addOneHourHHMM(hhmm) {
  var parts = String(hhmm || '00:00').split(':');
  var h = parseInt(parts[0], 10);
  if (isNaN(h)) h = 0;
  var m = parts[1] || '00';
  h = (h + 1) % 24;
  return (h < 10 ? '0' + h : String(h)) + ':' + m;
}

function portalEventToGoogleBody(ev, attendeeEmails) {
  var body = {
    summary: ev.title || '（無題の予定）',
    location: ev.location || undefined,
    description: ev.memo || undefined
  };
  if (ev.allDay) {
    var endDateObj = new Date(ev.eventDate + 'T00:00:00Z');
    endDateObj.setUTCDate(endDateObj.getUTCDate() + 1);
    body.start = { date: ev.eventDate };
    body.end = { date: endDateObj.toISOString().slice(0, 10) };
  } else {
    var startTime = ev.startTime || '00:00';
    var endTime = ev.endTime || addOneHourHHMM(startTime);
    body.start = { dateTime: ev.eventDate + 'T' + startTime + ':00', timeZone: 'Asia/Tokyo' };
    body.end = { dateTime: ev.eventDate + 'T' + endTime + ':00', timeZone: 'Asia/Tokyo' };
  }
  if (attendeeEmails && attendeeEmails.length) {
    body.attendees = attendeeEmails.map(function (email) { return { email: email }; });
  }
  /* Google側で非公開にした予定（ポータル側も非公開にそろえた予定）を直す時は、Google側も非公開のまま保つ。
   * PUTで送るので、ここで指定しないとGoogle側の「非公開」が外れてしまう。 */
  if (ev.isPrivate) body.visibility = 'private';
  return body;
}

/* action: 'create' | 'update' | 'delete'。
 * 作成者が未連携、または書き込み権限が無い（旧スコープのまま再連携していない等）
 * 場合は { synced: false } を返すのみで、呼び出し側はポータル内保存だけを継続する。 */
async function syncPortalEventToGoogle(env, action, eventRow, attendeeEmails) {
  var creator = await env.DB.prepare(
    'SELECT id, googleAccessToken, googleRefreshToken, googleTokenExpiry FROM users WHERE id = ?'
  ).bind(eventRow.creatorId).first();
  if (!creator || !creator.googleRefreshToken) return { synced: false, googleEventId: null, reason: 'not_connected' };
  var accessToken = await getValidGoogleAccessToken(env, creator);
  if (!accessToken) return { synced: false, googleEventId: null, reason: 'token_error' };

  if (action === 'delete') {
    if (!eventRow.googleEventId) return { synced: true, googleEventId: null };
    /* 失敗してもポータル側の削除は続行するが、失敗したことは呼び出し側に返す
     * （Googleに古い予定が残ったまま気づけない、を防ぐ）。もう無い予定(404/410)は成功扱い。 */
    try {
      var delRes = await fetch(
        'https://www.googleapis.com/calendar/v3/calendars/primary/events/' + encodeURIComponent(eventRow.googleEventId) + '?sendUpdates=all',
        { method: 'DELETE', headers: { Authorization: 'Bearer ' + accessToken } }
      );
      if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
        return { synced: false, googleEventId: eventRow.googleEventId, reason: 'failed' };
      }
    } catch (e) {
      return { synced: false, googleEventId: eventRow.googleEventId, reason: 'failed' };
    }
    return { synced: true, googleEventId: null };
  }

  var body = portalEventToGoogleBody(eventRow, attendeeEmails);
  var url = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
  var method = 'POST';
  if (action === 'update' && eventRow.googleEventId) {
    url += '/' + encodeURIComponent(eventRow.googleEventId);
    method = 'PUT';
  }
  url += '?sendUpdates=all';
  var res;
  try {
    res = await fetch(url, {
      method: method,
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (e) {
    return { synced: false, googleEventId: eventRow.googleEventId || null, reason: 'failed' };
  }
  if (!res.ok) {
    /* 書き込み権限不足（旧スコープのまま再連携していない）など。
     * ポータル内の予定はそのまま保持し、次回保存時に再度同期を試みる。 */
    return { synced: false, googleEventId: eventRow.googleEventId || null, reason: 'failed' };
  }
  var data = await res.json();
  return { synced: true, googleEventId: data.id || null };
}

/* ---- 期間指定・繰り返し登録：1回の作成操作から複数日分の予定（同じ内容）を
 * まとめて作る。カレンダー表示側は1日1件のイベントをそのまま描く仕組みを
 * そのまま使うため、ここでは日付を展開して複数行をINSERTするだけにする
 * （Googleカレンダー同期や非公開判定などの既存ロジックを変更せずに済む）。
 * repeatMode: 'none'（単発・従来通り）／'range'（期間内すべての日）／
 * 'weekly'（期間内の指定した曜日のみ）／'monthly'（開始日と同じ「日」で毎月）。
 * 終了条件（repeatEndMode）は3通りから選べる：
 *   'date'  … 終了日を直接指定（従来通り、repeatEndDate）
 *   'count' … 回数を指定（repeatCount：生成する予定の件数そのもの）
 *   'month' … 終了月を指定（repeatEndMonth="YYYY-MM"：その月の末日まで）
 * 件数の上限は、以前は1リクエストあたりのサブリクエスト数（Googleカレンダー
 * 同期のfetch等）を超えないよう40件までに制限していたが、作成処理をバッチ化
 * （INSERTとgoogleEventIdの反映をそれぞれ1回のバッチにまとめる）したことで
 * 大幅に緩和できるようになったため、誤操作（終了日の入力ミス等）による
 * 無制限増殖だけを防ぐ安全上の上限として、十分大きな値に引き上げている。 */
var PORTAL_EVENT_SERIES_MAX_COUNT = 500;

function pad2Srv(n) { return n < 10 ? '0' + n : String(n); }
function ymdToUTCDate(ymd) {
  var parts = String(ymd || '').split('-').map(function (x) { return parseInt(x, 10); });
  return new Date(Date.UTC(parts[0] || 1970, (parts[1] || 1) - 1, parts[2] || 1));
}
function utcDateToYmd(d) {
  return d.getUTCFullYear() + '-' + pad2Srv(d.getUTCMonth() + 1) + '-' + pad2Srv(d.getUTCDate());
}
/* "YYYY-MM" を、その年月の末日の "YYYY-MM-DD" に変換する（「◯月まで」指定用）。 */
function monthEndYmd(yyyymm) {
  var parts = String(yyyymm || '').split('-').map(function (x) { return parseInt(x, 10); });
  var y = parts[0], m = parts[1];
  if (!y || !m || m < 1 || m > 12) return null;
  var lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return y + '-' + pad2Srv(m) + '-' + pad2Srv(lastDay);
}

function expandPortalEventDates(data) {
  var startYmd = data.eventDate;
  var mode = (data.repeatMode === 'range' || data.repeatMode === 'weekly' || data.repeatMode === 'monthly') ? data.repeatMode : 'none';
  if (mode === 'none') {
    return { dates: [startYmd], error: null };
  }

  var endMode = (data.repeatEndMode === 'count' || data.repeatEndMode === 'month') ? data.repeatEndMode : 'date';
  var repeatCount = null;
  var endYmd = null;
  if (endMode === 'count') {
    repeatCount = parseInt(data.repeatCount, 10);
    if (!repeatCount || repeatCount < 1) return { dates: [startYmd], error: null };
  } else if (endMode === 'month') {
    endYmd = monthEndYmd(data.repeatEndMonth);
    if (!endYmd || endYmd < startYmd) return { dates: [startYmd], error: null };
  } else {
    endYmd = data.repeatEndDate;
    if (!endYmd || endYmd <= startYmd) return { dates: [startYmd], error: null };
  }

  var start = ymdToUTCDate(startYmd);

  if (mode === 'monthly') {
    /* 毎月（開始日と同じ「日」で繰り返す）。例えば31日始まりの場合、その「日」が
     * 存在しない月（2月など）はその月だけスキップする（28日などに繰り下げると、
     * 翌月分と重複した印象になりやすいため）。 */
    var originalDay = start.getUTCDate();
    var baseY = start.getUTCFullYear();
    var baseM = start.getUTCMonth();
    var monthlyDates = [];
    /* 回数指定（終了日が無い）の場合も、万一に備えて十分長い期間（40年＝480か月）を
     * 展開の上限にしておく（通常は件数が揃った時点でループを抜ける）。 */
    var maxMonthOffset = 480;
    for (var monthOffset = 0; monthOffset <= maxMonthOffset; monthOffset++) {
      var targetTotalMonth = baseM + monthOffset;
      var targetY = baseY + Math.floor(targetTotalMonth / 12);
      var targetM = targetTotalMonth % 12;
      var daysInTargetMonth = new Date(Date.UTC(targetY, targetM + 1, 0)).getUTCDate();
      if (originalDay > daysInTargetMonth) continue; // その月はその「日」が存在しないためスキップ
      var candidate = new Date(Date.UTC(targetY, targetM, originalDay));
      var candidateYmd = utcDateToYmd(candidate);
      if (endYmd && candidateYmd > endYmd) break;
      monthlyDates.push(candidateYmd);
      if (monthlyDates.length > PORTAL_EVENT_SERIES_MAX_COUNT) {
        return { dates: null, error: 'too_many_occurrences' };
      }
      if (endMode === 'count' && monthlyDates.length >= repeatCount) break;
    }
    if (!monthlyDates.length) monthlyDates.push(startYmd);
    return { dates: monthlyDates, error: null };
  }

  var weekdays = Array.isArray(data.repeatWeekdays) ? data.repeatWeekdays.filter(function (w) { return w >= 0 && w <= 6; }) : [];
  if (mode === 'weekly' && !weekdays.length) weekdays = [start.getUTCDay()];

  var dates = [];
  var cursor = new Date(start.getTime());
  /* 回数指定（終了日が無い）の場合も、万一に備えて十分長い期間（10年）を
   * 日付展開の上限にしておく（通常は件数が揃った時点でループを抜ける）。 */
  var hardStop = endYmd ? ymdToUTCDate(endYmd) : new Date(start.getTime() + 10 * 365 * 86400000);

  while (cursor.getTime() <= hardStop.getTime()) {
    if (mode === 'range' || weekdays.indexOf(cursor.getUTCDay()) !== -1) {
      dates.push(utcDateToYmd(cursor));
      if (dates.length > PORTAL_EVENT_SERIES_MAX_COUNT) {
        return { dates: null, error: 'too_many_occurrences' };
      }
      if (endMode === 'count' && dates.length >= repeatCount) break;
    }
    cursor = new Date(cursor.getTime() + 86400000);
  }
  if (!dates.length) dates.push(startYmd);
  return { dates: dates, error: null };
}

async function updatePortalEvent(env, id, data, creatorId) {
  var now = new Date().toISOString();
  var participantIds = Array.isArray(data.participantIds) ? data.participantIds.filter(Boolean) : [];
  if (creatorId && participantIds.indexOf(creatorId) === -1) participantIds.push(creatorId);
  var uniqueIds = participantIds.filter(function (v, i, arr) { return arr.indexOf(v) === i; });
  var namesById = await lookupUserNames(env, uniqueIds);
  var participants = uniqueIds.map(function (pid) { return { id: pid, name: namesById[pid] || '' }; });
  var setCols = ['title', 'eventDate', 'startTime', 'endTime', 'allDay', 'location', 'memo', 'isPrivate', 'tag', 'participantsJson', 'updatedAt'];
  var setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  var vals = [
    data.title || '', data.eventDate || '', data.allDay ? null : (data.startTime || null), data.allDay ? null : (data.endTime || null),
    data.allDay ? 1 : 0, data.location || '', data.memo || '', data.isPrivate ? 1 : 0, data.tag || null, JSON.stringify(participants), now
  ];
  /* 施設は、送られてきた時（確かめ済みの配列がある時）だけ書き換える。 */
  if (Array.isArray(data.cleanFacilityIds)) {
    setCols.push('facilityIdsJson');
    vals.push(JSON.stringify(data.cleanFacilityIds));
    setSql = setCols.map(function (c) { return c + ' = ?'; }).join(', ');
  }
  vals.push(id);
  var whereSql = ' WHERE id = ?';
  /* 施設を使う予定は、重なる予定が無い時だけ書く（同時の予約で2件とも通らないように） */
  if (Array.isArray(data.facilityGuardIds) && data.facilityGuardIds.length) {
    whereSql += ' AND NOT ' + facilityConflictExistsSql();
    vals = vals.concat(facilityConflictBinds(data.eventDate || '', id, data.facilityGuardIds, !!data.allDay, data.startTime, data.endTime));
  }
  var stmt = env.DB.prepare('UPDATE portal_events SET ' + setSql + whereSql);
  var updRes = await stmt.bind.apply(stmt, vals).run();
  if (data.facilityGuardIds && updRes && updRes.meta && updRes.meta.changes === 0) return null;
  return now;
}

/* ---- 社内ワークフロー（申請・承認） ---- */

async function nextRequestNo(env) {
  var result = await env.DB.prepare('SELECT requestNo FROM workflow_requests').all();
  var rows = result.results || [];
  var max = 0;
  rows.forEach(function (r) {
    var n = parseInt(r.requestNo, 10);
    if (!isNaN(n) && n > max) max = n;
  });
  var next = max + 1;
  var s = String(next);
  while (s.length < 5) s = '0' + s;
  return s;
}

async function isAdminUser(env, authedUserId) {
  var row = await env.DB.prepare('SELECT role FROM users WHERE id = ?').bind(authedUserId).first();
  return !!(row && row.role === '管理者');
}

async function lookupUserNames(env, ids) {
  var uniqueIds = ids.filter(Boolean).filter(function (v, i, arr) { return arr.indexOf(v) === i; });
  if (!uniqueIds.length) return {};
  var placeholders = uniqueIds.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare('SELECT id, name FROM users WHERE id IN (' + placeholders + ')');
  var result = await stmt.bind.apply(stmt, uniqueIds).all();
  var map = {};
  (result.results || []).forEach(function (r) { map[r.id] = r.name; });
  return map;
}

function normalizeConfirmers(list, requestStatus) {
  return (list || []).filter(function (c) { return c && c.id; }).map(function (c) {
    var o = { id: c.id, name: c.name || '' };
    o.comment = c.comment || '';
    if (c.status) {
      o.status = c.status;
      o.at = c.at || null;
    } else if (requestStatus === '承認済') {
      o.status = '確認待ち';
      o.at = null;
      o.legacy = true;
    } else {
      o.status = null;
      o.at = null;
    }
    return o;
  });
}

/* 2026-12-11 「今この人が何をする番か」をサーバー側で1か所で決める（未処理一覧・件数・ボタンの元）。
 *   審査中：承認者1／承認者2（自分の分が承認待ち）／最終承認者 の今の段
 *   承認済：確認者のうち、自分の分がまだ「確認待ち」
 *   それ以外（却下・取下げ・差し戻し）：なし
 * 承認・確認の実際の操作は、それぞれの処理でもう一度同じ条件を確かめる。 */
function workflowActionForUser(r, uid) {
  if (!uid || !r) return null;
  if (r.status === '審査中') {
    if (r.currentStep === 'approver1' && r.approver1Id === uid) return 'approver1';
    if (r.currentStep === 'approver2' && (r.approver2 || []).some(function (a) { return a && a.id === uid && a.status === '承認待ち'; })) return 'approver2';
    if (r.currentStep === 'final' && r.finalApproverId === uid) return 'final';
    return null;
  }
  if (r.status === '承認済') {
    if ((r.confirmers || []).some(function (c) { return c && c.id === uid && c.status === '確認待ち'; })) return 'confirm';
  }
  return null;
}

function parseWorkflowRequestRow(r) {
  var approver2;
  try { approver2 = JSON.parse(r.approver2Json || '[]'); } catch (e) { approver2 = []; }
  if (!Array.isArray(approver2)) approver2 = [];
  var fileNames;
  try { fileNames = JSON.parse(r.fileNames || '[]'); } catch (e) { fileNames = []; }
  if (!Array.isArray(fileNames)) fileNames = [];
  /* confirmers：最終承認者のあとに共有だけしたい人を複数人追加できる「確認」欄。
   * 承認フロー（currentStep／status）には一切関与しない、閲覧専用の宛先。 */
  var confirmers;
  try { confirmers = JSON.parse(r.confirmerJson || '[]'); } catch (e) { confirmers = []; }
  if (!Array.isArray(confirmers)) confirmers = [];
  /* 2026-12-11 確認者にも「確認待ち→確認済」の段を設けた。それ以前に最終承認された申請の
   * 確認者には状態が入っていないため、承認済なら「確認待ち」（legacy印つき）として返す。 */
  confirmers = normalizeConfirmers(confirmers, r.status);
  /* 送信一覧・受信一覧それぞれで「削除」（自分の画面からだけ非表示）した
   * ユーザーIDの一覧。画面側はこの配列に自分のIDが含まれていれば、該当する
   * 一覧からその申請を除外して表示する。 */
  var hiddenFromSenderIds;
  try { hiddenFromSenderIds = JSON.parse(r.hiddenFromSenderJson || '[]'); } catch (e) { hiddenFromSenderIds = []; }
  if (!Array.isArray(hiddenFromSenderIds)) hiddenFromSenderIds = [];
  var hiddenFromReceiverIds;
  try { hiddenFromReceiverIds = JSON.parse(r.hiddenFromReceiverJson || '[]'); } catch (e) { hiddenFromReceiverIds = []; }
  if (!Array.isArray(hiddenFromReceiverIds)) hiddenFromReceiverIds = [];
  var out = {};
  for (var k in r) { out[k] = r[k]; }
  out.approver2 = approver2;
  out.fileNames = fileNames;
  out.confirmers = confirmers;
  out.stepLog = parseStepLog(r.stepLogJson);
  delete out.stepLogJson;
  out.hiddenFromSenderIds = hiddenFromSenderIds;
  out.hiddenFromReceiverIds = hiddenFromReceiverIds;
  return out;
}

/* 申請の下書き：WF_DYNAMIC_FORMSの入力内容を、経路を決める前の段階で
 * 保存しておける機能。自分の下書きのみ一覧取得・更新・削除できる。 */
function parseWorkflowDraftRow(r) {
  var fieldValues;
  try { fieldValues = JSON.parse(r.fieldValuesJson || '{}'); } catch (e) { fieldValues = {}; }
  if (!fieldValues || typeof fieldValues !== 'object' || Array.isArray(fieldValues)) fieldValues = {};
  var fileValues;
  try { fileValues = JSON.parse(r.fileValuesJson || '{}'); } catch (e) { fileValues = {}; }
  if (!fileValues || typeof fileValues !== 'object' || Array.isArray(fileValues)) fileValues = {};
  var out = {};
  for (var k in r) { out[k] = r[k]; }
  out.fieldValues = fieldValues;
  out.fileValues = fileValues;
  return out;
}

/* ---- タスク管理：自分で作成し、他の人にも割り当てられるタスク。
 * 完了ボタンを押すまでタスク欄に表示され続ける（削除はしない。status を
 * '完了' に更新するのみ）。 */
function parseTaskRow(r) {
  var assignees;
  try { assignees = JSON.parse(r.assigneeJson || '[]'); } catch (e) { assignees = []; }
  if (!Array.isArray(assignees)) assignees = [];
  var fileNames;
  try { fileNames = JSON.parse(r.fileNames || '[]'); } catch (e) { fileNames = []; }
  if (!Array.isArray(fileNames)) fileNames = [];
  var out = {};
  for (var k in r) { out[k] = r[k]; }
  out.assignees = assignees;
  out.fileNames = fileNames;
  return out;
}

/* タスクの操作履歴（作成・ステータス変更・内容編集）を1行追加する。
 * 失敗しても本来の操作（作成・編集・ステータス変更）自体は止めない
 * （ベストエフォート：履歴はあくまで補助的な記録のため）。 */
async function insertTaskHistory(env, taskId, actorId, actorName, action, detail) {
  try {
    await env.DB.prepare(
      'INSERT INTO task_history (id, taskId, actorId, actorName, action, detail, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), taskId, actorId || null, actorName || '', action, detail, new Date().toISOString()).run();
  } catch (e) { /* 履歴記録の失敗は無視する */ }
}

async function insertWorkflowRequest(env, id, data, applicantId) {
  await ensureStepLogColumn(env);
  var now = new Date().toISOString();
  var requestNo = await nextRequestNo(env);
  var approver2Ids = Array.isArray(data.approver2Ids) ? data.approver2Ids.filter(Boolean) : [];
  var confirmerIds = Array.isArray(data.confirmerIds) ? data.confirmerIds.filter(Boolean) : [];
  var namesById = await lookupUserNames(env, [applicantId, data.approver1Id, data.finalApproverId].concat(approver2Ids).concat(confirmerIds));

  var approver2 = approver2Ids.map(function (aid) {
    return { id: aid, name: namesById[aid] || '', status: '承認待ち', at: null };
  });
  /* confirmers：承認フローには関与しない、最終承認後も含めて共有だけしたい人。 */
  var confirmers = confirmerIds.map(function (cid) {
    return { id: cid, name: namesById[cid] || '' };
  });

  /* 承認者1は任意。未選択の場合は、承認者2がいればそちらへ、いなければ
   * 最終承認へ直接進む（＝承認1のステップを丸ごとスキップする）。 */
  var insertCurrentStep = data.approver1Id ? 'approver1' : (approver2.length ? 'approver2' : 'final');
  var insertApprover1Status = data.approver1Id ? '承認待ち' : null;

  var cols = [
    'id', 'requestNo', 'workflowType', 'title', 'content', 'fileNames',
    'applicantId', 'applicantName',
    'approver1Id', 'approver1Name', 'approver1Status', 'approver1At',
    'approver2Json',
    'finalApproverId', 'finalApproverName', 'finalApproverStatus', 'finalApproverAt',
    'confirmerJson', 'stepLogJson',
    'currentStep', 'status', 'createdAt', 'updatedAt'
  ];
  var vals = [
    id, requestNo, data.workflowType || '', data.title || '', data.content || '',
    JSON.stringify(Array.isArray(data.fileNames) ? data.fileNames : []),
    applicantId, namesById[applicantId] || '',
    data.approver1Id || null, namesById[data.approver1Id] || '', insertApprover1Status, null,
    JSON.stringify(approver2),
    data.finalApproverId || null, namesById[data.finalApproverId] || '', '承認待ち', null,
    JSON.stringify(confirmers),
    JSON.stringify([{ step: 'applicant', userId: applicantId, name: namesById[applicantId] || '', action: '申請', comment: '', at: now }]),
    insertCurrentStep, '審査中', now, now
  ];
  var placeholders = cols.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare(
    'INSERT INTO workflow_requests (' + cols.join(', ') + ') VALUES (' + placeholders + ')'
  );
  await stmt.bind.apply(stmt, vals).run();
  /* 新規申請が届いた最初の相手（承認者1／それが無ければ承認者2の全員／
   * どちらも無ければ最終承認者）を、承認依頼メール通知の宛先として返す。 */
  var initialRecipientIds = data.approver1Id ? [data.approver1Id]
    : (approver2.length ? approver2Ids : (data.finalApproverId ? [data.finalApproverId] : []));
  return {
    now: now, requestNo: requestNo,
    initialRecipientIds: initialRecipientIds,
    applicantName: namesById[applicantId] || ''
  };
}

/* メール送信の実体：Gmail（SMTP・465番ポート／TLS）への直接送信。
 * 2026-12-19 Resend（メール配信サービス経由）をやめ、社内の別Worker
 * 「運用申込書システム（unyo-moshikomi）」で実際に動いているのと同じ方式
 * （cloudflare:socketsでsmtp.gmail.comへ直接TCP接続し、SMTP AUTH LOGINで
 * ログインして送信）に統一した。env.GMAIL_USER（送信元Gmailアドレス）・
 * env.GMAIL_APP_PASSWORD（Googleアカウントのアプリパスワード、シークレット）
 * のどちらかが未設定の場合は { ok:false, error:'not_configured' } を返す。
 * 呼び出し側（通知メール本体の処理）は、この関数の失敗を握りつぶして
 * 本来の処理（申請作成・タスク割り当て等）には影響させない。 */
async function sendGmailSmtp(env, opts) {
  var to = opts.to;
  var subject = opts.subject;
  var text = opts.text;
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) {
    return { ok: false, error: 'not_configured' };
  }
  var socket;
  try {
    socket = connect({ hostname: 'smtp.gmail.com', port: 465 }, { secureTransport: 'on' });
    var writer = socket.writable.getWriter();
    var reader = socket.readable.getReader();
    var encoder = new TextEncoder();
    var decoder = new TextDecoder();
    var buffer = '';
    var readResponse = async function () {
      while (true) {
        var lines = buffer.split('\r\n').filter(Boolean);
        var last = lines[lines.length - 1];
        if (last && /^\d{3} /.test(last)) {
          var codeMatch = buffer.match(/^(\d{3})/);
          var code = codeMatch ? parseInt(codeMatch[1], 10) : 0;
          var consumed = buffer;
          buffer = '';
          return { code: code, text: consumed };
        }
        var r = await reader.read();
        if (r.done) throw new Error('connection closed unexpectedly');
        buffer += decoder.decode(r.value, { stream: true });
      }
    };
    var cmd = async function (command, expectCode) {
      await writer.write(encoder.encode(command + '\r\n'));
      var res = await readResponse();
      if (expectCode && String(res.code).indexOf(String(expectCode)) !== 0) {
        throw new Error('"' + command.split(' ')[0] + '" -> ' + res.code + ' ' + res.text.trim().slice(0, 300));
      }
      return res;
    };
    var greeting = await readResponse();
    if (greeting.code !== 220) throw new Error('unexpected greeting ' + greeting.code);
    await cmd('EHLO workers.dev', 250);
    await cmd('AUTH LOGIN', 334);
    await cmd(btoa(env.GMAIL_USER), 334);
    await cmd(btoa(env.GMAIL_APP_PASSWORD), 235);
    await cmd('MAIL FROM:<' + env.GMAIL_USER + '>', 250);
    await cmd('RCPT TO:<' + to + '>', 25);
    await cmd('DATA', 354);
    var textB64 = smtpWrapBase64(Buffer.from(text, 'utf-8').toString('base64'));
    var message = [
      'From: ' + smtpEncodeMimeWord(env.GMAIL_SENDER_NAME || 'エイトファミリア社内ポータル') + ' <' + env.GMAIL_USER + '>',
      'To: <' + to + '>',
      'Subject: ' + smtpEncodeMimeWord(subject),
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      textB64
    ].join('\r\n');
    await writer.write(encoder.encode(message + '\r\n.\r\n'));
    var dataRes = await readResponse();
    if (dataRes.code !== 250) {
      throw new Error('DATA -> ' + dataRes.code + ' ' + dataRes.text.trim().slice(0, 300));
    }
    await cmd('QUIT').catch(function () {});
    await writer.close().catch(function () {});
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) ? e.message : String(e) };
  } finally {
    if (socket) {
      try { await socket.close(); } catch (e2) { /* 既に閉じている場合などは無視 */ }
    }
  }
}
function smtpWrapBase64(b64) {
  var lines = [];
  for (var i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join('\r\n');
}
function smtpEncodeMimeWord(str) {
  return '=?UTF-8?B?' + Buffer.from(str, 'utf-8').toString('base64') + '?=';
}

/* 承認依頼メール通知。env.GMAIL_USER／env.GMAIL_APP_PASSWORDが未設定の間も
 * 申請自体は従来どおり問題なく動作させるため、sendGmailSmtpの失敗は
 * ここで握りつぶして申請処理に影響させない。 */
async function sendApprovalRequestEmails(env, recipientUserIds, requestInfo) {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) return;
  var ids = (recipientUserIds || []).filter(Boolean);
  if (!ids.length) return;
  var placeholders = ids.map(function () { return '?'; }).join(', ');
  await ensureEmailNotifyColumn(env);
  await ensureNotifyPrefsColumn(env);
  var stmt = env.DB.prepare('SELECT id, name, notifyEmail, emailNotifyOff, notifyPrefs FROM users WHERE id IN (' + placeholders + ')');
  var result;
  try {
    result = await stmt.bind.apply(stmt, ids).all();
  } catch (e) {
    return;
  }
  /* メール通知を「受け取らない」にした人・この種類（approval_pending）の
   * メールを個別にオフにした人には送らない（パスワード設定の案内だけは必ず送る） */
  var rows = (result.results || []).filter(function (r) {
    return r.notifyEmail && !r.emailNotifyOff && notifyPrefAllows(parseNotifyPrefs(r.notifyPrefs), 'approval_pending', 'email');
  });
  if (!rows.length) return;
  var subject = '【社内ポータル】承認依頼：' + (requestInfo.title || requestInfo.workflowType || '新規申請');
  var bodyText =
    (requestInfo.applicantName || '申請者') + ' さんから承認依頼が届いています。\n\n' +
    '種別：' + (requestInfo.workflowType || '-') + '\n' +
    '件名：' + (requestInfo.title || '-') + '\n\n' +
    '社内ポータルの「申請一覧」からご確認のうえ、承認・確認をお願いします。\n' +
    (requestInfo.portalUrl || '');
  await Promise.all(rows.map(function (u) {
    return sendGmailSmtp(env, { to: u.notifyEmail, subject: subject, text: bodyText }).catch(function (e) { /* 通知メールの送信失敗は申請処理自体に影響させない */ });
  }));
}

/* プッシュ通知（Web Push）の送信。env.VAPID_PUBLIC_KEY／env.VAPID_PRIVATE_KEY の
 * どちらかが未設定の場合は、メール通知と同様に何もせず静かに終了する
 * （未設定の間も本来の操作には影響させないため）。
 * 端末側で購読が無効になっている場合（410 Gone・404 Not Found）は、
 * push_subscriptions から該当の購読を削除し、以後の無駄な送信を防ぐ。 */
async function sendPushToUsers(env, userIds, payload) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;
  var ids = (userIds || []).filter(Boolean);
  if (!ids.length) return;
  var placeholders = ids.map(function () { return '?'; }).join(', ');
  var stmt = env.DB.prepare('SELECT * FROM push_subscriptions WHERE userId IN (' + placeholders + ')');
  var result;
  try {
    result = await stmt.bind.apply(stmt, ids).all();
  } catch (e) {
    return;
  }
  var rows = result.results || [];
  if (!rows.length) return;
  try {
    webpush.setVapidDetails(env.VAPID_SUBJECT || 'mailto:info@8familiar.com', env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  } catch (e) {
    return;
  }
  var body = JSON.stringify(payload || {});
  await Promise.all(rows.map(function (sub) {
    var pushSubscription = {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.p256dh, auth: sub.auth }
    };
    return webpush.sendNotification(pushSubscription, body).catch(function (err) {
      if (err && (err.statusCode === 410 || err.statusCode === 404)) {
        return env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run().catch(function () {});
      }
      /* その他の一時的なエラー（通信エラー等）は無視し、通知処理全体を止めない */
    });
  }));
}

/* 汎用のメール通知送信。sendApprovalRequestEmailsと同じ仕組みだが、
 * 件名・本文を呼び出し側で自由に指定できるようにしたもの（ワークフロー決済済み・
 * タスク完了など、承認依頼以外のメール通知にも使う）。 */
async function sendNotificationEmails(env, recipientUserIds, subject, bodyText, opts) {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) return;
  var ids = (recipientUserIds || []).filter(Boolean);
  if (!ids.length) return;
  var placeholders = ids.map(function () { return '?'; }).join(', ');
  await ensureEmailNotifyColumn(env);
  await ensureNotifyPrefsColumn(env);
  var stmt = env.DB.prepare('SELECT id, name, notifyEmail, emailNotifyOff, notifyPrefs FROM users WHERE id IN (' + placeholders + ')');
  var result;
  try {
    result = await stmt.bind.apply(stmt, ids).all();
  } catch (e) {
    return;
  }
  var notifType = opts && opts.type;
  /* メール通知を「受け取らない」にした人、この種類（opts.type）のメールだけ
   * 個別にオフにした人には送らない（パスワード設定の案内等、typeを渡さない
   * 呼び出しは項目ごとの設定の対象外＝従来通り必ず送る）。 */
  var rows = (result.results || []).filter(function (r) {
    if (!r.notifyEmail) return false;
    if (!((opts && opts.force) || !r.emailNotifyOff)) return false;
    if (notifType && !notifyPrefAllows(parseNotifyPrefs(r.notifyPrefs), notifType, 'email')) return false;
    return true;
  });
  if (!rows.length) return;
  await Promise.all(rows.map(function (u) {
    return sendGmailSmtp(env, { to: u.notifyEmail, subject: subject, text: bodyText }).catch(function (e) { /* 通知メールの送信失敗は本来の処理に影響させない */ });
  }));
}

/* 2026-12-15 メール通知設定画面の「テストメールを送信」ボタン用。
 * 2026-12-19 Resend→Gmail SMTP（sendGmailSmtp）方式へ変更。
 * sendNotificationEmails等と違い、こちらは「本番でGmail送信の設定（送信元
 * アドレス・アプリパスワード）が有効になっているか」を本人がその場で確認
 * できるように、成功／失敗を黙って握りつぶさず、理由付きで呼び出し元へ返す。
 * アプリパスワード自体の値は絶対に返さない（設定されているかどうかの真偽値のみ）。 */
async function sendTestEmailToUser(env, userId) {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) {
    return { ok: false, reason: 'not_configured' };
  }
  var row;
  try {
    row = await env.DB.prepare('SELECT notifyEmail FROM users WHERE id = ?').bind(userId).first();
  } catch (e) {
    return { ok: false, reason: 'lookup_failed' };
  }
  if (!row || !row.notifyEmail) {
    return { ok: false, reason: 'no_address' };
  }
  var sendResult = await sendGmailSmtp(env, {
    to: row.notifyEmail,
    subject: '【社内ポータル】テストメール',
    text: 'これは社内ポータルの「表示設定」から送信したテストメールです。\nこのメールが届いていれば、タスク・予定などの通知メールも正常に届きます。'
  });
  if (!sendResult.ok) {
    return { ok: false, reason: 'smtp_error', detail: String(sendResult.error || '').slice(0, 300) };
  }
  return { ok: true, to: row.notifyEmail };
}

/* ---- 「新着お知らせ」（ユーザーチップのベルアイコン）----
 * 以下4種類のイベントが起きた対象者ごとに1行ずつ notifications テーブルへ保存する。
 * push通知・メール通知とは別に、アプリを開いている間はこの一覧からも確認できる
 * ようにするための、閲覧専用の記録（承認フロー自体には一切関与しない）。
 *   approval_pending : 自分の番でワークフローの承認待ちになったとき
 *   workflow_done    : 自分が申請したワークフローが最終決済されたとき（確認者の未完了は問わない）
 *   task_assigned    : 自分にタスクが割り当てられたとき
 *   task_completed   : 自分が依頼したタスクが完了にされたとき
 * 1人分の作成に失敗しても他の人への作成やメール・プッシュ通知自体には影響させない。 */
/* 2026-12-14 ポータルのお知らせと同じ内容をメールでも届ける。承認依頼・決済・確認のお願い・
 * タスク完了は前から別の所でメールを送っているので、二重にならないようそれ以外の種類だけここで送る。 */
var NOTIFICATION_TYPES_MAILED_HERE = {
  workflow_confirmed: true,
  task_assigned: true,
  poll_created: true,
  poll_cands_changed: true,
  poll_fixed: true,
  poll_due_soon: true,
  event_added: true
};
var PORTAL_ORIGIN = 'https://eight-familia-portal.radixtestchime.workers.dev';

/* 2026-12-20 「新着お知らせ」の全11種類。表示設定の「通知する項目」の
 * 一覧・サーバー側のバリデーション（保存できる型を絞る）の両方で使う。
 * ここに無い種類はnotifyPrefsを保存しても無視される（安全側）。 */
var NOTIFICATION_TYPE_KEYS = [
  'approval_pending', 'confirm_pending', 'workflow_confirmed', 'workflow_done',
  'task_assigned', 'task_completed',
  'poll_created', 'poll_cands_changed', 'poll_fixed', 'poll_due_soon',
  'event_added', 'event_comment', 'bulletin_posted'
];
/* users.notifyPrefs（JSON文字列）: { "<種類>": { "web": true/false, "email": true/false } }
 * 保存されていない種類・値は、従来通りすべてON（web/emailともに受け取る）として扱う。 */
function parseNotifyPrefs(raw) {
  if (!raw) return {};
  try {
    var p = JSON.parse(raw);
    return (p && typeof p === 'object') ? p : {};
  } catch (e) { return {}; }
}
function notifyPrefAllows(prefsObj, type, channel) {
  if (!prefsObj || !prefsObj[type]) return true;
  var v = prefsObj[type][channel];
  return v !== false;
}

async function createNotifications(env, userIds, type, title, body, url) {
  var ids = (userIds || []).filter(Boolean);
  if (!ids.length) return;
  /* 項目ごとの「ウェブ内（ポータルの新着お知らせ）」設定で、本人がこの種類を
   * 受け取らないよう選んでいれば、その人の分だけ記録自体を作らない。
   * 取得に失敗した場合は安全側として全員分そのまま記録する。 */
  var webIds = ids;
  try {
    await ensureNotifyPrefsColumn(env);
    var npPlaceholders = ids.map(function () { return '?'; }).join(', ');
    var npStmt = env.DB.prepare('SELECT id, notifyPrefs FROM users WHERE id IN (' + npPlaceholders + ')');
    var npResult = await npStmt.bind.apply(npStmt, ids).all();
    var prefsById = {};
    (npResult.results || []).forEach(function (r) { prefsById[r.id] = parseNotifyPrefs(r.notifyPrefs); });
    webIds = ids.filter(function (uid) { return notifyPrefAllows(prefsById[uid], type, 'web'); });
  } catch (e) { /* 取得失敗時は安全側として全員分そのまま記録する */ }
  var now = new Date().toISOString();
  await Promise.all(webIds.map(function (uid) {
    return env.DB.prepare(
      'INSERT INTO notifications (id, userId, type, title, body, url, isRead, createdAt) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    ).bind(crypto.randomUUID(), uid, type, title, body || '', url || '', now).run()
      .catch(function (e) { /* お知らせの記録失敗は本来の処理に影響させない */ });
  }));
  if (NOTIFICATION_TYPES_MAILED_HERE[type]) {
    try {
      await sendNotificationEmails(env, ids, '【社内ポータル】' + title,
        (body ? body + '\n\n' : '') + '社内ポータルでご確認ください。\n' + PORTAL_ORIGIN + (url || '/'),
        { type: type });
    } catch (e) { /* 通知メールの失敗は本来の処理に影響させない */ }
  }
}

async function withdrawWorkflowRequest(env, id, userId) {
  /* 申請者本人が、申請後の間違いなどで自分の稟議を取下げられるようにする。
   * 審査中（承認待ち・決裁待ち）のものに限り、申請者本人のみ取下げ可能。 */
  var row = await env.DB.prepare('SELECT * FROM workflow_requests WHERE id = ?').bind(id).first();
  if (!row) return { error: 'not_found' };
  if (row.applicantId !== userId) return { error: 'forbidden' };
  if (row.status !== '審査中') return { error: 'already_closed' };
  var now = new Date().toISOString();
  await ensureStepLogColumn(env);
  /* 2026-12-11 読んだ後に承認が進んでいたら取下げない（承認の記録を消さない・承認済を取下げに変えない） */
  var wdOk = await updateWorkflowIfUnchanged(env, row,
    'status = ?, currentStep = ?, stepLogJson = ?, updatedAt = ?',
    ['取下げ', 'withdrawn', stepLogWith(row, { step: 'applicant', userId: userId, name: row.applicantName || '', action: '取下げ', comment: '', at: now }), now]);
  if (!wdOk) return { error: 'conflict' };
  return { ok: true };
}

/* 2026-12-11 進行状況の記録（サイボウズのワークフローの「経路」と同じく、だれが・いつ・
 * 何をしたか・コメントを残す）。1件＝{ step, userId, name, action, comment, at }。
 *   step   : applicant / approver1 / approver2 / final / confirm
 *   action : 申請 / 再申請 / 取下げ / 承認 / 差し戻し / 却下 / 確認
 * 本番のD1へこちらから列を足せないため、初めて使う時にWorker自身が列を足す
 * （migration_051 と同じ中身。既にあれば何もしない）。 */
var stepLogColumnReady = false;

/* 2026-12-14 メール通知を本人が止められるようにする列（1＝メールを送らない・既定は送る）。
 * D1をこちらから直接いじれないため、ワークフローの記録と同じく Worker が初回に列を足す。 */
var emailNotifyColumnReady = false;
async function ensureEmailNotifyColumn(env) {
  if (emailNotifyColumnReady) return;
  try {
    await env.DB.prepare('SELECT emailNotifyOff FROM users LIMIT 1').first();
  } catch (e) {
    try { await env.DB.prepare('ALTER TABLE users ADD COLUMN emailNotifyOff INTEGER NOT NULL DEFAULT 0').run(); } catch (e2) { /* 同時に別の処理が足した等 */ }
    /* 足せたかを確かめ直す。まだ無ければ「済み」にせず、次の呼び出しでもう一度足す */
    try { await env.DB.prepare('SELECT emailNotifyOff FROM users LIMIT 1').first(); } catch (e3) { return; }
  }
  emailNotifyColumnReady = true;
}
/* 2026-12-15 よく使うリンクのうち、本人が隠したリンクの印（JSON文字列の配列）。
 * 全員共通・ファミライフのリンクを、本人の画面だけで出す／隠すを選べるようにする。 */
var hiddenLinksColumnReady = false;
async function ensureHiddenLinksColumn(env) {
  if (hiddenLinksColumnReady) return;
  try {
    await env.DB.prepare('SELECT hiddenQuickLinks FROM users LIMIT 1').first();
  } catch (e) {
    try { await env.DB.prepare('ALTER TABLE users ADD COLUMN hiddenQuickLinks TEXT').run(); } catch (e2) { /* 同時に別の処理が足した等 */ }
    try { await env.DB.prepare('SELECT hiddenQuickLinks FROM users LIMIT 1').first(); } catch (e3) { return; }
  }
  hiddenLinksColumnReady = true;
}
/* 2026-12-20 「新着お知らせ」の項目ごとに、メール・ポータル内（ウェブ）を
 * それぞれ本人が受け取るかどうか選べるようにする設定（JSON文字列の列）。 */
var notifyPrefsColumnReady = false;
async function ensureNotifyPrefsColumn(env) {
  if (notifyPrefsColumnReady) return;
  try {
    await env.DB.prepare('SELECT notifyPrefs FROM users LIMIT 1').first();
  } catch (e) {
    try { await env.DB.prepare('ALTER TABLE users ADD COLUMN notifyPrefs TEXT').run(); } catch (e2) { /* 同時に別の処理が足した等 */ }
    try { await env.DB.prepare('SELECT notifyPrefs FROM users LIMIT 1').first(); } catch (e3) { return; }
  }
  notifyPrefsColumnReady = true;
}
async function ensureStepLogColumn(env) {
  if (stepLogColumnReady) return;
  try {
    await env.DB.prepare('SELECT stepLogJson FROM workflow_requests LIMIT 1').first();
  } catch (e) {
    try { await env.DB.prepare('ALTER TABLE workflow_requests ADD COLUMN stepLogJson TEXT').run(); } catch (e2) { /* 同時に別の処理が足した等 */ }
  }
  stepLogColumnReady = true;
}

function parseStepLog(raw) {
  var l;
  try { l = JSON.parse(raw || '[]'); } catch (e) { l = []; }
  return Array.isArray(l) ? l : [];
}

function cleanWorkflowComment(c) {
  return typeof c === 'string' ? c.trim().slice(0, 1000) : '';
}

function stepLogWith(row, ev) {
  var l = parseStepLog(row.stepLogJson);
  l.push(ev);
  return JSON.stringify(l);
}

/* 承認・差し戻し・却下の書き込み。読んだ時から申請が変わっていない時だけ書く
 * （同じボタンの2回押しや、別の人の操作と重なった時に、後から来た方を止める）。 */
async function updateWorkflowIfUnchanged(env, row, setSql, values) {
  var stmt = env.DB.prepare('UPDATE workflow_requests SET ' + setSql + ' WHERE id = ? AND updatedAt IS ?');
  var res = await stmt.bind.apply(stmt, values.concat([row.id, row.updatedAt])).run();
  return !(res && res.meta && res.meta.changes === 0);
}

async function actOnWorkflowRequest(env, id, userId, step, decision, reason, comment) {
  await ensureStepLogColumn(env);
  var row = await env.DB.prepare('SELECT * FROM workflow_requests WHERE id = ?').bind(id).first();
  if (!row) return { error: 'not_found' };
  if (row.status !== '審査中') return { error: 'already_closed' };
  var now = new Date().toISOString();
  var note = cleanWorkflowComment(decision === 'return' ? (reason || comment) : comment);
  var info = { title: row.title, workflowType: row.workflowType, applicantName: row.applicantName };
  var actionLabel = decision === 'reject' ? '却下' : (decision === 'return' ? '差し戻し' : '承認');
  function logFor(stepName, name) {
    return stepLogWith(row, { step: stepName, userId: userId, name: name || '', action: actionLabel, comment: note, at: now });
  }

  if (step === 'approver1') {
    if (row.currentStep !== 'approver1') return { error: 'wrong_step' };
    if (row.approver1Id !== userId) return { error: 'not_your_turn' };
    var approver2ForStep1 = [];
    try { approver2ForStep1 = JSON.parse(row.approver2Json || '[]'); } catch (e) { approver2ForStep1 = []; }
    if (!Array.isArray(approver2ForStep1)) approver2ForStep1 = [];
    var log1 = logFor('approver1', row.approver1Name);
    var ok1;
    if (decision === 'reject') {
      ok1 = await updateWorkflowIfUnchanged(env, row,
        'approver1Status = ?, approver1At = ?, status = ?, currentStep = ?, stepLogJson = ?, updatedAt = ?',
        ['却下', now, '却下', 'rejected', log1, now]);
    } else if (decision === 'return') {
      ok1 = await updateWorkflowIfUnchanged(env, row,
        'approver1Status = ?, approver1At = ?, status = ?, currentStep = ?, returnReason = ?, stepLogJson = ?, updatedAt = ?',
        ['差し戻し', now, '差し戻し', 'returned', note || null, log1, now]);
    } else {
      var nextStep1 = approver2ForStep1.length ? 'approver2' : 'final';
      ok1 = await updateWorkflowIfUnchanged(env, row,
        'approver1Status = ?, approver1At = ?, currentStep = ?, stepLogJson = ?, updatedAt = ?',
        ['承認済', now, nextStep1, log1, now]);
      if (!ok1) return { error: 'conflict' };
      var nextRecipientIds1 = nextStep1 === 'approver2'
        ? approver2ForStep1.map(function (x) { return x.id; }).filter(Boolean)
        : (row.finalApproverId ? [row.finalApproverId] : []);
      if (nextRecipientIds1.length) return { ok: true, nextRecipientIds: nextRecipientIds1, requestInfo: info };
      return { ok: true };
    }
    return ok1 ? { ok: true } : { error: 'conflict' };
  }

  if (step === 'approver2') {
    if (row.currentStep !== 'approver2') return { error: 'wrong_step' };
    var list = [];
    try { list = JSON.parse(row.approver2Json || '[]'); } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === userId && list[i].status === '承認待ち') { idx = i; break; }
    }
    if (idx === -1) return { error: 'not_your_turn' };
    list[idx].at = now;
    list[idx].comment = note;
    var log2 = logFor('approver2', list[idx].name);
    var ok2;
    if (decision === 'reject') {
      list[idx].status = '却下';
      ok2 = await updateWorkflowIfUnchanged(env, row,
        'approver2Json = ?, status = ?, currentStep = ?, stepLogJson = ?, updatedAt = ?',
        [JSON.stringify(list), '却下', 'rejected', log2, now]);
    } else if (decision === 'return') {
      list[idx].status = '差し戻し';
      ok2 = await updateWorkflowIfUnchanged(env, row,
        'approver2Json = ?, status = ?, currentStep = ?, returnReason = ?, stepLogJson = ?, updatedAt = ?',
        [JSON.stringify(list), '差し戻し', 'returned', note || null, log2, now]);
    } else {
      list[idx].status = '承認済';
      var allApproved = list.every(function (x) { return x.status === '承認済'; });
      var newStep = allApproved ? 'final' : 'approver2';
      ok2 = await updateWorkflowIfUnchanged(env, row,
        'approver2Json = ?, currentStep = ?, stepLogJson = ?, updatedAt = ?',
        [JSON.stringify(list), newStep, log2, now]);
      if (!ok2) return { error: 'conflict' };
      if (newStep === 'final' && row.finalApproverId) return { ok: true, nextRecipientIds: [row.finalApproverId], requestInfo: info };
      return { ok: true };
    }
    return ok2 ? { ok: true } : { error: 'conflict' };
  }

  if (step === 'final') {
    if (row.currentStep !== 'final') return { error: 'wrong_step' };
    if (row.finalApproverId !== userId) return { error: 'not_your_turn' };
    var logF = logFor('final', row.finalApproverName);
    if (decision === 'reject') {
      var okR = await updateWorkflowIfUnchanged(env, row,
        'finalApproverStatus = ?, finalApproverAt = ?, status = ?, currentStep = ?, stepLogJson = ?, updatedAt = ?',
        ['却下', now, '却下', 'rejected', logF, now]);
      return okR ? { ok: true } : { error: 'conflict' };
    }
    if (decision === 'return') {
      var okT = await updateWorkflowIfUnchanged(env, row,
        'finalApproverStatus = ?, finalApproverAt = ?, status = ?, currentStep = ?, returnReason = ?, stepLogJson = ?, updatedAt = ?',
        ['差し戻し', now, '差し戻し', 'returned', note || null, logF, now]);
      return okT ? { ok: true } : { error: 'conflict' };
    }
    /* 最終承認と同時に、確認者を「確認待ち」にする（最終承認者本人が確認者にも
     * 入っている場合は、その人の分は確認済とする）。確認者へはここで知らせる。 */
    var finConfirmersRaw;
    try { finConfirmersRaw = JSON.parse(row.confirmerJson || '[]'); } catch (e) { finConfirmersRaw = []; }
    if (!Array.isArray(finConfirmersRaw)) finConfirmersRaw = [];
    var finConfirmers = finConfirmersRaw.filter(function (c) { return c && c.id; }).map(function (c) {
      var self = c.id === userId;
      return { id: c.id, name: c.name || '', status: self ? '確認済' : '確認待ち', at: self ? now : null, comment: '' };
    });
    var finLog = parseStepLog(logF);
    finConfirmers.forEach(function (c) {
      if (c.status === '確認済') finLog.push({ step: 'confirm', userId: c.id, name: c.name, action: '確認', comment: '', at: now });
    });
    var okA = await updateWorkflowIfUnchanged(env, row,
      'finalApproverStatus = ?, finalApproverAt = ?, status = ?, currentStep = ?, confirmerJson = ?, stepLogJson = ?, updatedAt = ?',
      ['承認済', now, '承認済', 'done', JSON.stringify(finConfirmers), JSON.stringify(finLog), now]);
    if (!okA) return { error: 'conflict' };
    var finResult = {
      ok: true,
      requestInfo: info,
      confirmerNotifyIds: finConfirmers.filter(function (c) { return c.status === '確認待ち'; }).map(function (c) { return c.id; })
    };
    /* 最終決済が完了した時点で、申請者本人へ通知する（申請者自身が最終承認者を兼ねる時は不要）。 */
    if (row.applicantId && row.applicantId !== userId) finResult.completedApplicantId = row.applicantId;
    return finResult;
  }

  return { error: 'invalid_step' };
}

/* 2026-12-11 確認者が「確認しました」を押す。承認済の申請だけ。自分の分だけ確認済にする。
 * 確認者の欄はJSONで持っているため、同時に2人が押しても消し合わないよう、
 * 読んだ時と同じ中身の時だけ書き込み、違っていたら読み直してやり直す。 */
async function confirmWorkflowRequest(env, id, userId, comment) {
  await ensureStepLogColumn(env);
  var note = cleanWorkflowComment(comment);
  for (var attempt = 0; attempt < 3; attempt++) {
    var row = await env.DB.prepare('SELECT * FROM workflow_requests WHERE id = ?').bind(id).first();
    if (!row) return { error: 'not_found' };
    if (row.status !== '承認済') return { error: 'not_approved' };
    var raw;
    try { raw = JSON.parse(row.confirmerJson || '[]'); } catch (e) { raw = []; }
    if (!Array.isArray(raw)) raw = [];
    var list = normalizeConfirmers(raw, row.status).map(function (c) {
      return { id: c.id, name: c.name, status: c.status, at: c.at, comment: c.comment || '' };
    });
    var mine = list.filter(function (c) { return c.id === userId; })[0];
    if (!mine) return { error: 'forbidden' };
    if (mine.status === '確認済') return { ok: true, already: true };
    var now = new Date().toISOString();
    mine.status = '確認済';
    mine.at = now;
    mine.comment = note;
    var cfLog = stepLogWith(row, { step: 'confirm', userId: userId, name: mine.name, action: '確認', comment: note, at: now });
    var upd = await env.DB.prepare(
      'UPDATE workflow_requests SET confirmerJson = ?, stepLogJson = ?, updatedAt = ? WHERE id = ? AND confirmerJson IS ? AND stepLogJson IS ?'
    ).bind(JSON.stringify(list), cfLog, now, id, row.confirmerJson, row.stepLogJson === undefined ? null : row.stepLogJson).run();
    if (upd && upd.meta && upd.meta.changes === 0) continue;
    return {
      ok: true,
      applicantId: (row.applicantId && row.applicantId !== userId) ? row.applicantId : null,
      confirmerName: mine.name,
      allConfirmed: list.every(function (c) { return c.status === '確認済'; }),
      requestInfo: { title: row.title, workflowType: row.workflowType, applicantName: row.applicantName }
    };
  }
  return { error: 'conflict' };
}

/* 2026-12-11 まだ確認していない確認者へ知らせ直す（承認済の申請だけ）。
 * 申請者・承認者・最終承認者・管理者が押せる。 */
async function confirmerReminderTargets(env, id, userId) {
  var row = await env.DB.prepare('SELECT * FROM workflow_requests WHERE id = ?').bind(id).first();
  if (!row) return { error: 'not_found' };
  if (row.status !== '承認済') return { error: 'not_approved' };
  var r = parseWorkflowRequestRow(row);
  var involved = r.applicantId === userId || r.approver1Id === userId || r.finalApproverId === userId ||
    (r.approver2 || []).some(function (a) { return a && a.id === userId; });
  if (!involved && !(await isAdminUser(env, userId))) return { error: 'forbidden' };
  var ids = (r.confirmers || []).filter(function (c) { return c.status === '確認待ち'; }).map(function (c) { return c.id; });
  return { ok: true, ids: ids, requestInfo: { title: row.title, workflowType: row.workflowType, applicantName: row.applicantName } };
}

async function notifyConfirmers(env, ids, info, requestId, isReminder) {
  if (!ids || !ids.length) return;
  var label = info.title || info.workflowType || '申請';
  var who = info.applicantName || '申請者';
  var url = '/?openWorkflow=' + encodeURIComponent(requestId);
  try {
    await sendNotificationEmails(env, ids,
      '【社内ポータル】' + (isReminder ? '確認のお願い（再送）' : '確認のお願い') + '：' + label,
      who + 'さんの「' + label + '」が最終承認されました。\n' +
      'あなたは確認者に入っています。内容を確かめて、社内ポータルの「申請一覧」→「未処理一覧」から「確認しました」を押してください。\n\n' +
      'https://eight-familia-portal.radixtestchime.workers.dev/',
      { type: 'confirm_pending' });
  } catch (e) { /* 通知メールの失敗は処理に影響させない */ }
  try {
    await sendPushToUsers(env, ids, {
      title: '確認をお願いします',
      body: who + 'さんの「' + label + '」が承認されました。確認者として確認してください。',
      url: url
    });
  } catch (e) { /* プッシュ通知の失敗は処理に影響させない */ }
  try {
    await createNotifications(env, ids, 'confirm_pending', 'ワークフローの確認があります',
      who + 'さんの「' + label + '」（承認済）', url);
  } catch (e) { /* お知らせ記録の失敗は処理に影響させない */ }
}

async function resubmitWorkflowRequest(env, id, userId, data) {
  await ensureStepLogColumn(env);
  /* 差し戻された申請を、申請者が内容を確認・修正のうえ再申請する。
   * 承認ルート（承認者1・承認者2・最終承認者・確認者）は変更せず、
   * 各ステップの承認状況だけを「承認待ち」にリセットして審査を最初からやり直す。 */
  var row = await env.DB.prepare('SELECT * FROM workflow_requests WHERE id = ?').bind(id).first();
  if (!row) return { error: 'not_found' };
  if (row.applicantId !== userId) return { error: 'forbidden' };
  if (row.status !== '差し戻し') return { error: 'not_returned' };
  var now = new Date().toISOString();

  var approver2 = [];
  try { approver2 = JSON.parse(row.approver2Json || '[]'); } catch (e) { approver2 = []; }
  if (!Array.isArray(approver2)) approver2 = [];
  approver2 = approver2.map(function (a) { return { id: a.id, name: a.name, status: '承認待ち', at: null }; });
  var nextStep = row.approver1Id ? 'approver1' : (approver2.length ? 'approver2' : 'final');
  var newApprover1Status = row.approver1Id ? '承認待ち' : null;

  var title = (data && typeof data.title === 'string' && data.title.trim()) ? data.title : row.title;
  var content = (data && typeof data.content === 'string') ? data.content : (row.content || '');
  var fileNames;
  if (data && Array.isArray(data.fileNames)) {
    fileNames = data.fileNames;
  } else {
    try { fileNames = JSON.parse(row.fileNames || '[]'); } catch (e) { fileNames = []; }
    if (!Array.isArray(fileNames)) fileNames = [];
  }

  var resubRes = await env.DB.prepare(
    'UPDATE workflow_requests SET title = ?, content = ?, fileNames = ?, ' +
    'approver1Status = ?, approver1At = ?, approver2Json = ?, finalApproverStatus = ?, finalApproverAt = ?, ' +
    'returnReason = ?, status = ?, currentStep = ?, stepLogJson = ?, updatedAt = ? WHERE id = ? AND updatedAt IS ?'
  ).bind(
    title, content, JSON.stringify(fileNames),
    newApprover1Status, null, JSON.stringify(approver2), '承認待ち', null,
    null, '審査中', nextStep,
    stepLogWith(row, { step: 'applicant', userId: userId, name: row.applicantName || '', action: '再申請', comment: '', at: now }),
    now, id, row.updatedAt
  ).run();
  /* 2026-12-11 読んだ後に別の操作が入っていたら再申請しない（記録を消さない） */
  if (resubRes && resubRes.meta && resubRes.meta.changes === 0) return { error: 'conflict' };
  return { ok: true };
}

/* 送信一覧・受信一覧の「削除」：あくまでその人の画面から表示させなくするだけで、
 * 申請データ自体（他の関係者から見える内容・承認フロー）は一切変更しない。
 * list === 'sender' は送信一覧（申請者本人のみ）、list === 'receiver' は
 * 受信一覧（承認者1・承認者2・最終承認者のいずれかとして関与している人のみ）
 * から、それぞれそのユーザーIDを非表示リストに追加／削除する。 */
async function setWorkflowRequestHidden(env, id, userId, list, hidden) {
  var row = await env.DB.prepare('SELECT * FROM workflow_requests WHERE id = ?').bind(id).first();
  if (!row) return { error: 'not_found' };
  var col;
  if (list === 'sender') {
    if (row.applicantId !== userId) return { error: 'forbidden' };
    col = 'hiddenFromSenderJson';
  } else if (list === 'receiver') {
    var approver2 = [];
    try { approver2 = JSON.parse(row.approver2Json || '[]'); } catch (e) { approver2 = []; }
    if (!Array.isArray(approver2)) approver2 = [];
    var receiverConfirmers = [];
    try { receiverConfirmers = JSON.parse(row.confirmerJson || '[]'); } catch (e) { receiverConfirmers = []; }
    if (!Array.isArray(receiverConfirmers)) receiverConfirmers = [];
    var isInvolved = row.approver1Id === userId || row.finalApproverId === userId ||
      approver2.some(function (a) { return a.id === userId; }) ||
      receiverConfirmers.some(function (c) { return c && c.id === userId; });
    if (!isInvolved) return { error: 'forbidden' };
    col = 'hiddenFromReceiverJson';
  } else {
    return { error: 'invalid_request' };
  }
  var ids;
  try { ids = JSON.parse(row[col] || '[]'); } catch (e) { ids = []; }
  if (!Array.isArray(ids)) ids = [];
  if (hidden) {
    if (ids.indexOf(userId) === -1) ids.push(userId);
  } else {
    ids = ids.filter(function (x) { return x !== userId; });
  }
  /* これは本人の表示設定にすぎないため、他の関係者に見える updatedAt は更新しない。 */
  await env.DB.prepare('UPDATE workflow_requests SET ' + col + ' = ? WHERE id = ?').bind(JSON.stringify(ids), id).run();
  return { ok: true };
}

/* ---- 日程アンケート（参加・不参加 ＋ 候補日の○△×投票）----
 * 保険会社との研修日決めや社内レク等で、参加可否と候補日ごとの都合(○△×)を
 * 社員から集め、ポータルの予定（portal_events）として確定させるための機能。
 * 権限：作成者・管理者のみ設定変更／削除／日程決定ができ、回答できるのは
 * poll_members に登録された「答える人」（＋作成者・管理者）のみ（コードレビューと
 * 同様、サーバー側で必ず権限チェックする）。 */

var POLL_DATE_VOTE_VALUES = ['o', 's', 'x'];
var POLL_ATTEND_VALUES = ['yes', 'maybe', 'no'];

/* 候補の文字（例「12/15（火） 9:00〜10:00」「14時〜」）から開始・終了の時刻を読む。
 * 時刻が無ければ null（従来どおり終日の予定にする）。 */
function parsePollCandTimeRange(label) {
  var s = String(label || '').replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); }).replace(/：/g, ':');
  s = s.replace(/^\s*(?:\d{4}[\/\-年.])?\s*\d{1,2}[\/\-月.]\d{1,2}日?/, '');
  var re = /(午前|午後|AM|PM|am|pm)?\s*(\d{1,2})(?::(\d{2})|時(?:(\d{1,2})分?|半)?)/g;
  var times = [], m, pm = false;
  while ((m = re.exec(s)) && times.length < 2) {
    if (m[1]) pm = /午後|PM|pm/.test(m[1]);
    var h = parseInt(m[2], 10);
    if (pm && h < 12) h += 12;
    var mi = m[3] != null ? parseInt(m[3], 10) : (m[4] != null ? parseInt(m[4], 10) : (/半$/.test(m[0]) ? 30 : 0));
    if (h > 23 || mi > 59) continue;
    times.push((h < 10 ? '0' : '') + h + ':' + (mi < 10 ? '0' : '') + mi);
  }
  if (!times.length) return null;
  /* 終わりが始まりより前・同じ（例 10:00〜9:00）は、勝手に直さず「読めない」として返す */
  return { startTime: times[0], endTime: times[1] || null, bad: !!(times[1] && times[1] <= times[0]) };
}

function cleanPollCandsInput(raw) {
  var arr = Array.isArray(raw) ? raw : [];
  var seen = {};
  return arr.slice(0, 60).map(function (c, i) {
    var label = String((c && c.label) || '').trim().slice(0, 60);
    var date = (c && typeof c.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.date)) ? c.date : null;
    var cid = (c && typeof c.id === 'string' && c.id && c.id.length <= 40 && !seen[c.id]) ? c.id : crypto.randomUUID();
    seen[cid] = true;
    return { id: cid, label: label, date: date, sort: i };
  }).filter(function (c) { return !!c.label; });
}

function cleanPollMemberIdsInput(raw, validIds) {
  var arr = Array.isArray(raw) ? raw : [];
  var valid = {};
  (validIds || []).forEach(function (v) { valid[v] = true; });
  var out = [];
  var seen = {};
  arr.forEach(function (v) {
    if (typeof v === 'string' && valid[v] && !seen[v]) { seen[v] = true; out.push(v); }
  });
  return out;
}

async function loadPollDetail(env, pollId) {
  var poll = await env.DB.prepare('SELECT * FROM polls WHERE id = ?').bind(pollId).first();
  if (!poll) return null;
  var candsResult = await env.DB.prepare('SELECT id, label, date FROM poll_cands WHERE pollId = ? ORDER BY sort').bind(pollId).all();
  var membersResult = await env.DB.prepare(
    'SELECT pm.userId AS id, u.name AS name, u.department AS department FROM poll_members pm LEFT JOIN users u ON u.id = pm.userId WHERE pm.pollId = ?'
  ).bind(pollId).all();
  var answersResult = await env.DB.prepare(
    'SELECT pa.userId AS id, u.name AS name, pa.attend AS attend, pa.dates AS dates, pa.comment AS comment, pa.updatedAt AS updatedAt ' +
    'FROM poll_answers pa LEFT JOIN users u ON u.id = pa.userId WHERE pa.pollId = ? ORDER BY pa.updatedAt'
  ).bind(pollId).all();
  var answers = (answersResult.results || []).map(function (r) {
    var dates;
    try { dates = JSON.parse(r.dates || '{}'); } catch (e) { dates = {}; }
    if (!dates || typeof dates !== 'object') dates = {};
    return { id: r.id, name: r.name || '', attend: r.attend || null, dates: dates, comment: r.comment || '', updatedAt: r.updatedAt };
  });
  return {
    poll: poll,
    cands: candsResult.results || [],
    members: membersResult.results || [],
    answers: answers
  };
}

/* 締切日(dueDate)を過ぎている場合も、管理画面の「受付を締め切る」(closed列)と
 * 同様に回答を受け付けない状態として扱う（日付のみの比較のため、当日中は回答可）。
 * 「今日」は日本時間で数える（世界時で数えると、締切の翌日0〜9時も回答できてしまう）。 */
function jstTodayYmd() {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
function isPollDuePassed(poll) {
  if (!poll.dueDate) return false;
  return jstTodayYmd() > poll.dueDate;
}
function isPollClosedNow(poll) {
  return !!poll.closed || isPollDuePassed(poll);
}

/* Googleに予定があったのに消せなかった（失敗・未連携・鍵切れ）か。もともとGoogleに無い予定は対象外。 */
function googleDeleteLeftOver(row, res) {
  return !!(row && row.googleEventId) && !(res && res.synced);
}

/* 日程アンケートで決めた予定に入れる人：今の「答える人」のうち、参加と答え（参加を聞く時）、
 * 決めた枠に×を付けていない人。作る人は必ず入れる。 */
async function computePollFixParticipants(env, pollRow, candId) {
  var answersResult = await env.DB.prepare(
    'SELECT pa.userId AS userId, pa.attend AS attend, pa.dates AS dates FROM poll_answers pa JOIN poll_members pm ON pm.pollId = pa.pollId AND pm.userId = pa.userId WHERE pa.pollId = ?'
  ).bind(pollRow.id).all();
  var ids = (answersResult.results || []).filter(function (r) {
    if (pollRow.askAttend && r.attend !== 'yes') return false;
    var dv = null;
    try { dv = (JSON.parse(r.dates || '{}') || {})[candId]; } catch (e) { dv = null; }
    return dv !== 'x';
  }).map(function (r) { return r.userId; });
  if (ids.indexOf(pollRow.creatorId) === -1) ids.push(pollRow.creatorId);
  var uniqueIds = ids.filter(function (v, i, arr) { return arr.indexOf(v) === i; });
  var namesById = await lookupUserNames(env, uniqueIds);
  return {
    ids: uniqueIds,
    namesById: namesById,
    participants: uniqueIds.map(function (pid) { return { id: pid, name: namesById[pid] || '' }; })
  };
}

/* 決めた後に回答（参加・○△×）が変わったら、決めた予定の参加者とGoogleの招待を合わせ直す。
 * 戻り値の googleSync：'none'（Google連動なし・変化なし）/'ok'/'not_connected'/'token_error'/'failed' */
async function refreshPollFixedEventParticipants(env, pollRow) {
  if (!pollRow.fixedCandId || !pollRow.fixedEventId) return { updated: false, googleSync: 'none' };
  var evRow = await env.DB.prepare('SELECT * FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).first();
  if (!evRow) return { updated: false, googleSync: 'none' };
  var calc = await computePollFixParticipants(env, pollRow, pollRow.fixedCandId);
  var oldIds = [];
  try { oldIds = (JSON.parse(evRow.participantsJson || '[]') || []).map(function (p) { return p && p.id; }).filter(Boolean); } catch (e) { oldIds = []; }
  var same = oldIds.length === calc.ids.length && calc.ids.every(function (pid) { return oldIds.indexOf(pid) !== -1; });
  if (same) return { updated: false, googleSync: 'none' };
  /* 先にGoogleへ反映し、うまくいった時（またはGoogleと連動していない・作った人が未連携の時）だけ
   * ポータルの参加者を書き換える。途中で失敗したら何も書き換えない＝参加者が違うままなので、
   * 次の回答・設定の保存でもう一度合わせ直しを試す。 */
  var googleSync = 'none';
  if (evRow.googleEventId) {
    var syncRes;
    try {
      var emails = await lookupUserEmails(env, calc.ids.filter(function (pid) { return pid !== pollRow.creatorId; }));
      syncRes = await syncPortalEventToGoogle(env, 'update', evRow, emails);
    } catch (e) { syncRes = { synced: false, reason: 'failed' }; }
    if (syncRes.synced) googleSync = 'ok';
    else if (syncRes.reason === 'not_connected') googleSync = 'not_connected';
    else return { updated: false, googleSync: syncRes.reason || 'failed' };
  }
  await env.DB.prepare('UPDATE portal_events SET participantsJson = ?, updatedAt = ? WHERE id = ?')
    .bind(JSON.stringify(calc.participants), new Date().toISOString(), evRow.id).run();
  return { updated: true, googleSync: googleSync };
}

async function canAccessPoll(env, poll, userId, isAdmin) {
  if (isAdmin || poll.creatorId === userId) return true;
  var row = await env.DB.prepare('SELECT 1 AS x FROM poll_members WHERE pollId = ? AND userId = ?').bind(poll.id, userId).first();
  return !!row;
}

/* 締切前日のリマインド（毎日のCron Triggerから呼ばれる）。未回答の「答える人」にだけ、
 * push通知と「新着お知らせ」を送る。失敗しても他のアンケートの処理を止めない。 */
async function runDuePollReminders(env) {
  var jstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
  var tomorrow = new Date(Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate() + 1));
  var tomorrowYmd = tomorrow.toISOString().slice(0, 10);
  var duePolls;
  try {
    duePolls = await env.DB.prepare('SELECT id, title FROM polls WHERE dueDate = ? AND closed = 0').bind(tomorrowYmd).all();
  } catch (e) { return; }
  var rows = duePolls.results || [];
  for (var i = 0; i < rows.length; i++) {
    try {
      var poll = rows[i];
      var membersResult = await env.DB.prepare('SELECT userId FROM poll_members WHERE pollId = ?').bind(poll.id).all();
      var answersResult = await env.DB.prepare('SELECT userId FROM poll_answers WHERE pollId = ?').bind(poll.id).all();
      var answeredSet = {};
      (answersResult.results || []).forEach(function (r) { answeredSet[r.userId] = true; });
      var unanswered = (membersResult.results || []).map(function (r) { return r.userId; })
        .filter(function (uid) { return !answeredSet[uid]; });
      if (!unanswered.length) continue;
      await sendPushToUsers(env, unanswered, {
        title: '日程アンケートの締切は明日です',
        body: '「' + poll.title + '」はまだ回答されていません。締切は明日までです。',
        url: '/?openPoll=' + encodeURIComponent(poll.id)
      });
      await createNotifications(
        env, unanswered, 'poll_due_soon',
        '日程アンケートの締切は明日です',
        '「' + poll.title + '」はまだ回答されていません。',
        '/?openPoll=' + encodeURIComponent(poll.id)
      );
    } catch (e) { /* 1件の失敗で他のアンケートの通知を止めない */ }
  }
}

async function handleApi(pathname, request, env, authedUserId) {
  var parts = pathname.split('/').filter(Boolean); // ["api", "properties", ":id"?]
  var resource = parts[1];
  var id = parts[2] ? decodeURIComponent(parts[2]) : null;

  if (resource === 'me') {
    if (request.method === 'GET' && !id) {
      await ensureEmailNotifyColumn(env);
      await ensureHiddenLinksColumn(env);
      await ensureNotifyPrefsColumn(env);
      var meRow = await env.DB.prepare(
        'SELECT id, name, email, notifyEmail, emailNotifyOff, notifyPrefs, hiddenQuickLinks, department, role, title, kana, quickLinks, workflowLastSeenAt, themeAccent, themeBg, calendarColor, calendarWatchIds, calendarViewMode FROM users WHERE id = ?'
      ).bind(authedUserId).first();
      if (!meRow) return json({ error: 'not_found' }, 404);
      return json(meRow);
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'properties') {
    /* 2026-12-11 管理者だけ削除できる（誤登録・試しの登録を消すため。おでんの合図）。
     * ほかの記録から使われている時は消さずに 409（先にそちらを消す）。 */
    if (request.method === 'DELETE' && id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var delRow_properties = await env.DB.prepare('SELECT id FROM properties WHERE id = ?').bind(id).first();
      if (!delRow_properties) return json({ error: 'not_found' }, 404);
      var used_progress_records = await env.DB.prepare('SELECT COUNT(*) AS n FROM progress_records WHERE propertyId = ?').bind(id).first();
      if (used_progress_records && used_progress_records.n > 0) return json({ error: 'in_use', usedBy: '契約・審査進捗', count: used_progress_records.n }, 409);
      await env.DB.prepare('DELETE FROM properties WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    if (request.method === 'GET' && !id) {
      var listResult = await env.DB.prepare('SELECT * FROM properties').all();
      return json(listResult.results || []);
    }
    if (request.method === 'POST' && !id) {
      var createData;
      try { createData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var newId = crypto.randomUUID();
      await insertProperty(env, newId, createData || {});
      return json({ id: newId });
    }
    if (request.method === 'PUT' && id) {
      var updateData;
      try { updateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      await updateProperty(env, id, updateData || {});
      return json({ id: id });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'progress') {
    /* 2026-12-11 管理者だけ削除できる（誤登録・試しの登録を消すため）。銀行の拡張の行も一緒に消す。 */
    if (request.method === 'DELETE' && id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var delRow_progress = await env.DB.prepare('SELECT id FROM progress_records WHERE id = ?').bind(id).first();
      if (!delRow_progress) return json({ error: 'not_found' }, 404);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM progress_bank_ext WHERE id = ?').bind(id),
        env.DB.prepare('DELETE FROM progress_records WHERE id = ?').bind(id)
      ]);
      return json({ ok: true });
    }
    if (request.method === 'GET' && !id) {
      /* 2026-12-11 1つのSQLで両方の表の列を合わせて読むと、D1の「1回で返せる列の数」を超えて
       * 「too many columns in result set」で500になっていた（本番の契約・審査進捗が開けなかった）。
       * 2回に分けて読み、id で合わせる。結果の形は以前の LEFT JOIN と同じ（銀行の拡張が無い行はその列が null）。 */
      var progressRows = (await env.DB.prepare('SELECT * FROM progress_records').all()).results || [];
      var bankExtRows = (await env.DB.prepare('SELECT id, ' + BANK_EXT_FIELDS.join(', ') + ' FROM progress_bank_ext').all()).results || [];
      var bankExtById = {};
      bankExtRows.forEach(function (r) { bankExtById[r.id] = r; });
      progressRows.forEach(function (row) {
        var ext = bankExtById[row.id] || null;
        BANK_EXT_FIELDS.forEach(function (f) { row[f] = ext ? ext[f] : null; });
      });
      return json(progressRows);
    }
    if (request.method === 'POST' && !id) {
      var progressCreateData;
      try { progressCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var newProgressId = crypto.randomUUID();
      await insertProgressRecord(env, newProgressId, progressCreateData || {});
      await upsertProgressBankExt(env, newProgressId, progressCreateData || {});
      return json({ id: newProgressId });
    }
    if (request.method === 'PUT' && id) {
      var progressUpdateData;
      try { progressUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      await updateProgressRecord(env, id, progressUpdateData || {});
      await upsertProgressBankExt(env, id, progressUpdateData || {});
      return json({ id: id });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'properties2') {
    /* 2026-12-11 管理者だけ削除できる（誤登録・試しの登録を消すため。おでんの合図）。
     * ほかの記録から使われている時は消さずに 409（先にそちらを消す）。 */
    if (request.method === 'DELETE' && id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var delRow_properties2 = await env.DB.prepare('SELECT id FROM properties2 WHERE id = ?').bind(id).first();
      if (!delRow_properties2) return json({ error: 'not_found' }, 404);
      var used_deals2 = await env.DB.prepare('SELECT COUNT(*) AS n FROM deals2 WHERE property2Id = ?').bind(id).first();
      if (used_deals2 && used_deals2.n > 0) return json({ error: 'in_use', usedBy: '案件進捗', count: used_deals2.n }, 409);
      await env.DB.prepare('DELETE FROM properties2 WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    if (request.method === 'GET' && !id) {
      await autoAdvanceProperty2Statuses(env);
      var p2ListResult = await env.DB.prepare('SELECT * FROM properties2 ORDER BY propertyNo').all();
      return json(p2ListResult.results || []);
    }
    if (request.method === 'POST' && !id) {
      var p2CreateData;
      try { p2CreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var newP2Id = crypto.randomUUID();
      var p2CreateResult = await insertProperty2(env, newP2Id, p2CreateData || {});
      return json({ id: newP2Id, propertyNo: p2CreateResult.propertyNo });
    }
    if (request.method === 'PUT' && id) {
      var p2UpdateData;
      try { p2UpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      await updateProperty2(env, id, p2UpdateData || {});
      return json({ id: id });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'deals') {
    if (request.method === 'GET' && !id) {
      var dealListResult = await env.DB.prepare('SELECT * FROM deals2').all();
      return json(dealListResult.results || []);
    }
    if (request.method === 'POST' && !id) {
      var dealCreateData;
      try { dealCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!dealCreateData || !dealCreateData.property2Id) return json({ error: 'invalid_request' }, 400);
      var newDealId = crypto.randomUUID();
      await insertDeal(env, newDealId, dealCreateData);
      // 案件化: 紐づく物件のステータスを「申込あり」に変更
      await setProperty2Status(env, dealCreateData.property2Id, '申込あり');
      return json({ id: newDealId });
    }
    if (request.method === 'PUT' && id) {
      var dealUpdateData;
      try { dealUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      await updateDeal(env, id, dealUpdateData || {});
      // SBJ・イオンいずれかの決済日が入力されたら物件を「販売済」にし、販売中一覧から消す
      var settlementDate = dealUpdateData.sbjSettlementDate || dealUpdateData.aeonSettlementDate;
      if (settlementDate) {
        var dealRow = await env.DB.prepare('SELECT property2Id FROM deals2 WHERE id = ?').bind(id).first();
        if (dealRow && dealRow.property2Id) {
          await setProperty2Status(env, dealRow.property2Id, '販売済');
        }
      }
      return json({ id: id });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'progress-table') {
    if (request.method === 'GET' && !id) {
      var ptListResult = await env.DB.prepare('SELECT * FROM progress_table_deals ORDER BY createdAt DESC').all();
      return json((ptListResult.results || []).map(expandPtRow));
    }
    if (request.method === 'POST' && !id) {
      var ptCreateData;
      try { ptCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var newPtId = crypto.randomUUID();
      await insertPtDeal(env, newPtId, ptCreateData || {});
      return json({ id: newPtId });
    }
    if (request.method === 'PUT' && id) {
      var ptUpdateData;
      try { ptUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      await updatePtDeal(env, id, ptUpdateData || {});
      return json({ id: id });
    }
    if (request.method === 'DELETE' && id) {
      await env.DB.prepare('DELETE FROM progress_table_deals WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'vacancies') {
    if (request.method === 'GET' && !id) {
      var vacListResult = await env.DB.prepare('SELECT * FROM vacancy_listings ORDER BY createdAt DESC').all();
      return json(vacListResult.results || []);
    }
    if (request.method === 'POST' && !id) {
      var vacCreateData;
      try { vacCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var newVacId = crypto.randomUUID();
      await insertVacancy(env, newVacId, vacCreateData || {});
      return json({ id: newVacId });
    }
    if (request.method === 'PUT' && id) {
      var vacUpdateData;
      try { vacUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      await updateVacancy(env, id, vacUpdateData || {});
      return json({ id: id });
    }
    if (request.method === 'DELETE' && id) {
      await env.DB.prepare('DELETE FROM vacancy_listings WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'customers') {
    /* 2026-12-11 管理者だけ削除できる（誤登録・試しの登録を消すため。おでんの合図）。
     * ほかの記録から使われている時は消さずに 409（先にそちらを消す）。 */
    if (request.method === 'DELETE' && id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var delRow_customers = await env.DB.prepare('SELECT id FROM customers WHERE id = ?').bind(id).first();
      if (!delRow_customers) return json({ error: 'not_found' }, 404);
      await env.DB.prepare('DELETE FROM customers WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    if (request.method === 'GET' && !id) {
      var custListResult = await env.DB.prepare('SELECT * FROM customers ORDER BY customerNo').all();
      return json((custListResult.results || []).map(parseCustomerRow));
    }
    if (request.method === 'POST' && !id) {
      var custCreateData;
      try { custCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var newCustId = crypto.randomUUID();
      var custCreateResult = await insertCustomer(env, newCustId, custCreateData || {});
      return json({ id: newCustId, customerNo: custCreateResult.customerNo });
    }
    if (request.method === 'PUT' && id) {
      var custUpdateData;
      try { custUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      await updateCustomer(env, id, custUpdateData || {});
      return json({ id: id });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'users') {
    if (request.method === 'GET' && !id) {
      /* パスワードハッシュ・saltそのものはクライアントへ一切返さない。
       * 管理者メニューに「設定済み／未設定」を表示できるよう、有無（真偽値）だけを
       * hasPassword として付け加える。 */
      await ensureEmailNotifyColumn(env);
      await ensurePhoneColumn(env);
      var usersResult = await env.DB.prepare(
        'SELECT id, name, email, notifyEmail, emailNotifyOff, department, role, title, kana, phone, workEmail, quickLinks, googleConnectedAt, calendarColor, passwordHash FROM users'
      ).all();
      /* 2026-12-16 一般の社員には、他の社員の私用メール・通知先・パスワード設定の有無・個人リンクを返さない
       * （名簿を作ったことで目に付くため。管理者メニューは管理者だけが使うので管理者には今までどおり返す）。 */
      var usersViewerIsAdmin = await isAdminUser(env, authedUserId);
      var usersOut = (usersResult.results || []).map(function (u) {
        var hasPassword = !!u.passwordHash;
        delete u.passwordHash;
        u.hasPassword = hasPassword;
        if (!usersViewerIsAdmin && u.id !== authedUserId) {
          delete u.email; delete u.notifyEmail; delete u.emailNotifyOff; delete u.hasPassword; delete u.quickLinks;
        }
        return u;
      });
      return json(usersOut);
    }
    if (request.method === 'PUT' && id) {
      var userData;
      try { userData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }

      /* 管理者メニューからのパスワードリセット／初回設定リンクの発行：管理者のみ実行可能。
       * passwordHash/passwordSaltをクリアするだけで、新しいパスワードそのものは
       * 設定しない。以前はこの後、対象ユーザーが次回ログイン時にユーザー一覧から
       * 自分を選ぶだけで（本人確認なしに）新しいパスワードを設定できてしまって
       * いたため（アカウント乗っ取りの穴）、ここで使い捨てトークンを発行し、
       * そのトークンを含むリンクを経由しないと設定できないようにする。
       * トークンは48時間で失効し、DBにはそのハッシュだけを保存する。
       * 管理者を含め、誰もそのユーザーの新しいパスワードそのものを知ることはない。 */
      if (userData && userData.resetPassword === true) {
        if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
        var resetTargetRow = await env.DB.prepare('SELECT id, name, notifyEmail FROM users WHERE id = ?').bind(id).first();
        if (!resetTargetRow) return json({ error: 'user_not_found' }, 404);
        var setupToken = randomUrlSafeToken();
        var setupTokenHash = await sha256Hex(setupToken);
        var setupExpiresAt = new Date(Date.now() + PASSWORD_SETUP_TOKEN_TTL_MS).toISOString();
        /* sessionVersionも同時に進めることで、この社員が既にログイン済みで
         * 持っている古いセッションCookieを、新しい設定リンクの発行と同時に
         * 即座に失効させる（コードレビュー指摘7）。 */
        await env.DB.prepare(
          'UPDATE users SET passwordHash = NULL, passwordSalt = NULL, passwordSetupTokenHash = ?, passwordSetupTokenExpiresAt = ?, sessionVersion = sessionVersion + 1 WHERE id = ?'
        ).bind(setupTokenHash, setupExpiresAt, id).run();
        var setupUrl = new URL(request.url).origin + '/login.html?setup=' + encodeURIComponent(id) + '&token=' + encodeURIComponent(setupToken);
        if (resetTargetRow.notifyEmail) {
          try {
            await sendNotificationEmails(
              env, [id], 'エイトファミリア社内ポータル：パスワード設定のご案内',
              resetTargetRow.name + '様\n\n社内ポータルのパスワードを設定（再設定）してください。\n下記のリンクから、48時間以内にご自身で新しいパスワードを設定していただけます。\n\n' + setupUrl + '\n\n※このリンクは一度使用するか、48時間が経過すると無効になります。\n心当たりがない場合は、このメールを破棄してください。',
              { force: true }
            );
          } catch (e) { /* メール送信に失敗しても、管理者にはリンクを返すため致命的ではない */ }
        }
        return json({ ok: true, setupUrl: setupUrl, expiresAt: setupExpiresAt, emailedTo: resetTargetRow.notifyEmail || null });
      }

      var field = Object.keys(userData || {})[0];
      if (!field || USER_EDITABLE_FIELDS.indexOf(field) === -1) {
        return json({ error: 'invalid_field' }, 400);
      }
      /* 所属・権限の変更は管理者メニュー専用の操作であり、誰でも変更できて
       * しまうと自分や他人の権限を勝手に「管理者」へ昇格できてしまうため、
       * 対象が自分自身であっても必ず管理者のみに限定する。
       * それ以外の項目（よく使うリンク・表示設定・カレンダー関連など）は、
       * 本人による自己設定として従来どおり誰でも自分の分だけ変更できる。
       * 2026-12-15 notifyEmail（通知先メールアドレス）は、以前はここに
       * 含めて管理者限定にしていたが、社員本人が自分の通知先を登録・変更
       * できるようにしたいとのことで、自己編集（isSelfEdit）も許可する
       * 対象へ変更した。他人のnotifyEmailを変更できるのは引き続き管理者のみ。 */
      var isSelfEdit = id === authedUserId;
      var editorIsAdmin = await isAdminUser(env, authedUserId);
      if (field === 'department' || field === 'role') {
        if (!editorIsAdmin) return json({ error: 'forbidden' }, 403);
      } else if (!isSelfEdit && !editorIsAdmin) {
        return json({ error: 'forbidden' }, 403);
      }
      if (field === 'emailNotifyOff') {
        await ensureEmailNotifyColumn(env);
        userData[field] = userData[field] ? 1 : 0;
      }
      if (field === 'hiddenQuickLinks') {
        await ensureHiddenLinksColumn(env);
        var hiddenArr = [];
        try { hiddenArr = JSON.parse(String(userData[field] || '[]')); } catch (e) { hiddenArr = []; }
        if (!Array.isArray(hiddenArr)) hiddenArr = [];
        hiddenArr = hiddenArr.filter(function (k) { return typeof k === 'string' && k.length <= 600; }).slice(0, 200);
        userData[field] = JSON.stringify(hiddenArr);
      }
      if (field === 'phone') {
        /* 2026-12-16 ユーザー名簿の連絡先。数字・ハイフン・括弧・+・空白だけ、30字まで。空なら消す */
        await ensurePhoneColumn(env);
        var phoneVal = String(userData[field] == null ? '' : userData[field]).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/[ｰー－―‐]/g, '-').trim();
        if (phoneVal.length > 30 || (phoneVal && !/^[0-9+\-() ]+$/.test(phoneVal))) return json({ error: 'invalid_phone' }, 400);
        userData[field] = phoneVal || null;
      }
      if (field === 'workEmail') {
        await ensurePhoneColumn(env);
        var weVal = String(userData[field] == null ? '' : userData[field]).trim();
        if (weVal.length > 120 || (weVal && !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(weVal))) return json({ error: 'invalid_email' }, 400);
        userData[field] = weVal || null;
      }
      if (field === 'notifyPrefs') {
        /* 2026-12-20 「新着お知らせ」の項目ごとのメール／ウェブ内設定。
         * 既知の種類（NOTIFICATION_TYPE_KEYS）・web/emailの真偽値のみを
         * 保存し、それ以外は無視する（任意のキー・値が保存されるのを防ぐ）。 */
        await ensureNotifyPrefsColumn(env);
        var npRaw = {};
        try { npRaw = JSON.parse(String(userData[field] || '{}')); } catch (e) { npRaw = {}; }
        if (!npRaw || typeof npRaw !== 'object') npRaw = {};
        var npClean = {};
        NOTIFICATION_TYPE_KEYS.forEach(function (k) {
          if (npRaw[k] && typeof npRaw[k] === 'object') {
            npClean[k] = { web: npRaw[k].web !== false, email: npRaw[k].email !== false };
          }
        });
        userData[field] = JSON.stringify(npClean);
      }
      await env.DB.prepare('UPDATE users SET ' + field + ' = ? WHERE id = ?')
        .bind(userData[field], id).run();
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && id) {
      /* 主に運用開始前の重複登録・誤登録ユーザーを管理者メニューから整理する
       * ための機能。管理者のみ実行可能。自分自身の削除は防止する（ログアウト
       * できなくなるため）。 */
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      if (id === authedUserId) {
        return json({ error: 'cannot_delete_self' }, 400);
      }
      await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'workflow-requests') {
    if (request.method === 'GET' && !id) {
      await ensureStepLogColumn(env);
      var wfListResult = await env.DB.prepare('SELECT * FROM workflow_requests ORDER BY requestNo DESC').all();
      var wfParsedRows = (wfListResult.results || []).map(parseWorkflowRequestRow);
      /* 関係者（申請者・承認者1・承認者2・最終承認者・確認者）以外には見せない
       * （コードレビュー指摘5：一覧が関係者で絞られず全件返っていた問題への対応）。
       * 管理者はすべて閲覧できる。フロントエンドはこの一覧を「自分の申請」
       * 「承認待ち」「受信一覧」に分けて表示するだけなので、関係者分だけ返せば
       * 従来の画面表示は変わらない。 */
      if (!(await isAdminUser(env, authedUserId))) {
        wfParsedRows = wfParsedRows.filter(function (r) {
          if (r.applicantId === authedUserId || r.approver1Id === authedUserId || r.finalApproverId === authedUserId) return true;
          if ((r.approver2 || []).some(function (a) { return a && a.id === authedUserId; })) return true;
          if ((r.confirmers || []).some(function (a) { return a && a.id === authedUserId; })) return true;
          return false;
        });
      }
      wfParsedRows.forEach(function (r) { r.myAction = workflowActionForUser(r, authedUserId); });
      return json(wfParsedRows);
    }
    if (request.method === 'POST' && !id) {
      var wfCreateData;
      try { wfCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      /* 承認者1は任意（未選択の場合は承認者2、それも無ければ最終承認へ直接進む）。
       * 最終承認者のみ必須。 */
      if (!wfCreateData || !wfCreateData.finalApproverId) {
        return json({ error: 'invalid_request' }, 400);
      }
      var newWfId = crypto.randomUUID();
      var wfCreateResult = await insertWorkflowRequest(env, newWfId, wfCreateData, authedUserId);
      /* 承認依頼メール通知（新規申請時のみ）。送信に失敗しても申請自体は
       * 既に成功しているため、ここでの失敗が応答に影響しないようにする。 */
      try {
        await sendApprovalRequestEmails(env, wfCreateResult.initialRecipientIds, {
          applicantName: wfCreateResult.applicantName,
          title: wfCreateData.title,
          workflowType: wfCreateData.workflowType,
          portalUrl: 'https://eight-familia-portal.radixtestchime.workers.dev/'
        });
      } catch (e) { /* 通知メールの失敗は申請処理に影響させない */ }
      try {
        await sendPushToUsers(env, wfCreateResult.initialRecipientIds, {
          title: '承認待ちの申請があります',
          body: (wfCreateResult.applicantName || '申請者') + 'さんから「' + (wfCreateData.title || wfCreateData.workflowType || '申請') + '」の承認依頼が届いています。',
          url: '/?openWorkflow=' + encodeURIComponent(newWfId)
        });
      } catch (e) { /* プッシュ通知の失敗は申請処理に影響させない */ }
      try {
        await createNotifications(
          env, wfCreateResult.initialRecipientIds, 'approval_pending',
          'ワークフローの承認があります',
          (wfCreateResult.applicantName || '申請者') + 'さんからの「' + (wfCreateData.title || wfCreateData.workflowType || '申請') + '」',
          '/?openWorkflow=' + encodeURIComponent(newWfId)
        );
      } catch (e) { /* お知らせ記録の失敗は申請処理に影響させない */ }
      return json({ id: newWfId, requestNo: wfCreateResult.requestNo });
    }
    if (request.method === 'PUT' && id) {
      var wfActionData;
      try { wfActionData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!wfActionData || !wfActionData.step) {
        return json({ error: 'invalid_request' }, 400);
      }
      if (wfActionData.step === 'withdraw') {
        var wfWithdrawResult = await withdrawWorkflowRequest(env, id, authedUserId);
        if (wfWithdrawResult.error) return json(wfWithdrawResult, 400);
        return json({ ok: true });
      }
      if (wfActionData.step === 'resubmit') {
        var wfResubmitResult = await resubmitWorkflowRequest(env, id, authedUserId, wfActionData);
        if (wfResubmitResult.error) return json(wfResubmitResult, 400);
        return json({ ok: true });
      }
      if (wfActionData.step === 'hide') {
        var wfHideResult = await setWorkflowRequestHidden(
          env, id, authedUserId,
          wfActionData.list === 'receiver' ? 'receiver' : 'sender',
          wfActionData.hidden !== false
        );
        if (wfHideResult.error) return json(wfHideResult, 400);
        return json({ ok: true });
      }
      if (wfActionData.step === 'confirm') {
        var cfResult = await confirmWorkflowRequest(env, id, authedUserId, wfActionData.comment);
        if (cfResult.error) return json(cfResult, 400);
        if (cfResult.applicantId) {
          var cfLabel = cfResult.requestInfo.title || cfResult.requestInfo.workflowType || '申請';
          var cfBody = '「' + cfLabel + '」を' + (cfResult.confirmerName || '確認者') + 'さんが確認しました。' + (cfResult.allConfirmed ? '（確認者全員の確認が済みました）' : '');
          try {
            await sendPushToUsers(env, [cfResult.applicantId], { title: '申請が確認されました', body: cfBody, url: '/?openWorkflow=' + encodeURIComponent(id) });
          } catch (e) { /* プッシュ通知の失敗は処理に影響させない */ }
          try {
            await createNotifications(env, [cfResult.applicantId], 'workflow_confirmed', '申請したワークフローが確認されました', cfBody, '/?openWorkflow=' + encodeURIComponent(id));
          } catch (e) { /* お知らせ記録の失敗は処理に影響させない */ }
        }
        return json({ ok: true });
      }
      if (wfActionData.step === 'remind-confirmers') {
        var rmResult = await confirmerReminderTargets(env, id, authedUserId);
        if (rmResult.error) return json(rmResult, 400);
        await notifyConfirmers(env, rmResult.ids, rmResult.requestInfo, id, true);
        return json({ ok: true, notified: rmResult.ids.length });
      }
      if (!wfActionData.decision) {
        return json({ error: 'invalid_request' }, 400);
      }
      var actResult = await actOnWorkflowRequest(env, id, authedUserId, wfActionData.step, wfActionData.decision, wfActionData.reason, wfActionData.comment);
      if (actResult.error === 'conflict') return json(actResult, 409);
      if (actResult.error) return json(actResult, 400);
      if (actResult.nextRecipientIds && actResult.nextRecipientIds.length) {
        /* 承認の番が次の承認者へ進んだ場合、その人（たち）へもメール・プッシュで通知する
         * （新規申請時の初回通知と同じ内容・仕組み）。失敗しても承認操作自体には影響させない。 */
        try {
          await sendApprovalRequestEmails(env, actResult.nextRecipientIds, {
            applicantName: actResult.requestInfo.applicantName,
            title: actResult.requestInfo.title,
            workflowType: actResult.requestInfo.workflowType,
            portalUrl: 'https://eight-familia-portal.radixtestchime.workers.dev/'
          });
        } catch (e) { /* 通知メールの失敗は承認処理に影響させない */ }
        try {
          await sendPushToUsers(env, actResult.nextRecipientIds, {
            title: '承認待ちの申請があります',
            body: (actResult.requestInfo.applicantName || '申請者') + 'さんからの「' + (actResult.requestInfo.title || actResult.requestInfo.workflowType || '申請') + '」の承認があなたの番になりました。',
            url: '/?openWorkflow=' + encodeURIComponent(id)
          });
        } catch (e) { /* プッシュ通知の失敗は承認処理に影響させない */ }
        try {
          await createNotifications(
            env, actResult.nextRecipientIds, 'approval_pending',
            'ワークフローの承認があります',
            (actResult.requestInfo.applicantName || '申請者') + 'さんからの「' + (actResult.requestInfo.title || actResult.requestInfo.workflowType || '申請') + '」',
            '/?openWorkflow=' + encodeURIComponent(id)
          );
        } catch (e) { /* お知らせ記録の失敗は承認処理に影響させない */ }
      }
      if (actResult.confirmerNotifyIds && actResult.confirmerNotifyIds.length) {
        await notifyConfirmers(env, actResult.confirmerNotifyIds, actResult.requestInfo, id, false);
      }
      /* 最終決済が完了した場合は、申請者本人へ「決済されました」の通知を送る
       * （確認者の確認が未完了でも、決済フロー自体はここで完了しているため通知する）。 */
      if (actResult.completedApplicantId) {
        var doneSubject = '【社内ポータル】決済完了：' + (actResult.requestInfo.title || actResult.requestInfo.workflowType || '申請');
        var doneBodyText =
          'あなたが申請した「' + (actResult.requestInfo.title || actResult.requestInfo.workflowType || '申請') + '」が最終決済されました。\n\n' +
          '社内ポータルの「申請一覧」からご確認いただけます。\n' +
          'https://eight-familia-portal.radixtestchime.workers.dev/';
        try {
          await sendNotificationEmails(env, [actResult.completedApplicantId], doneSubject, doneBodyText, { type: 'workflow_done' });
        } catch (e) { /* 通知メールの失敗は承認処理に影響させない */ }
        try {
          await sendPushToUsers(env, [actResult.completedApplicantId], {
            title: '申請が決済されました',
            body: '「' + (actResult.requestInfo.title || actResult.requestInfo.workflowType || '申請') + '」が最終決済されました。',
            url: '/?openWorkflow=' + encodeURIComponent(id)
          });
        } catch (e) { /* プッシュ通知の失敗は承認処理に影響させない */ }
        try {
          await createNotifications(
            env, [actResult.completedApplicantId], 'workflow_done',
            '申請したワークフローが決済されました',
            '「' + (actResult.requestInfo.title || actResult.requestInfo.workflowType || '申請') + '」',
            '/?openWorkflow=' + encodeURIComponent(id)
          );
        } catch (e) { /* お知らせ記録の失敗は承認処理に影響させない */ }
      }
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'workflow-files' && request.method === 'POST' && !id) {
    /* ワークフロー申請の添付資料アップロード。申請作成前にファイルをR2へ保存し、
     * 返却されたidを申請データのfileNamesへ入れて送信する（承認者側はこのidで
     * プレビュー・ダウンロードできる： /files/wfreq/:id ）。 */
    var wfFileForm;
    try { wfFileForm = await request.formData(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
    var wfFile = wfFileForm.get('file');
    if (!wfFile || typeof wfFile.arrayBuffer !== 'function') return json({ error: 'no_file' }, 400);
    var wfFileId = crypto.randomUUID();
    var wfFileContentType = wfFile.type || 'application/octet-stream';
    await env.MYOSOKU_BUCKET.put('wfreq/' + wfFileId, wfFile.stream(), {
      httpMetadata: { contentType: wfFileContentType },
      customMetadata: { fileName: wfFile.name || 'ファイル', uploadedBy: authedUserId }
    });
    return json({ id: wfFileId, name: wfFile.name || 'ファイル', size: wfFile.size || 0, contentType: wfFileContentType });
  }

  if (resource === 'task-files' && request.method === 'POST' && !id) {
    /* タスクの添付ファイルアップロード。以前はファイル名の文字列だけを保存していて
     * 実体がどこにも保存されていなかったため、担当者が添付しても誰も中身を見られない
     * 状態だった。ワークフロー添付（/api/workflow-files）と同じ仕組みでR2へ保存し、
     * 返却されたid・ファイル名・サイズ・種類をタスクのfileNamesへ入れて送信する
     * （/files/taskfile/:id でプレビュー・ダウンロードできる）。 */
    var taskFileForm;
    try { taskFileForm = await request.formData(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
    var taskFile = taskFileForm.get('file');
    if (!taskFile || typeof taskFile.arrayBuffer !== 'function') return json({ error: 'no_file' }, 400);
    var taskFileId = crypto.randomUUID();
    var taskFileContentType = taskFile.type || 'application/octet-stream';
    await env.MYOSOKU_BUCKET.put('taskfile/' + taskFileId, taskFile.stream(), {
      httpMetadata: { contentType: taskFileContentType },
      customMetadata: { fileName: taskFile.name || 'ファイル', uploadedBy: authedUserId }
    });
    return json({ id: taskFileId, name: taskFile.name || 'ファイル', size: taskFile.size || 0, contentType: taskFileContentType });
  }

  if (resource === 'workflow-drafts') {
    /* 申請の下書き保存：動的ワークフロー（WF_DYNAMIC_FORMS）の入力内容を、
     * 申請経路を決める前の段階で保存しておける機能。自分の下書きのみ
     * 一覧取得・更新・削除ができる（他人の下書きは見えない）。
     * fieldValuesJson … フィールドkeyごとの入力値（チェックボックスはtrue/false）
     * fileValuesJson … フィールドkeyごとの添付ファイル参照（{id, name, size, contentType}）。
     *   添付ファイルは選択した時点で /api/workflow-files にすでにアップロード
     *   済みのため、下書き保存時にはその参照を保存するだけでよい。 */
    if (request.method === 'GET' && !id) {
      var wfdListResult = await env.DB.prepare('SELECT * FROM workflow_drafts WHERE applicantId = ? ORDER BY updatedAt DESC').bind(authedUserId).all();
      return json((wfdListResult.results || []).map(parseWorkflowDraftRow));
    }
    if (request.method === 'POST' && !id) {
      var wfdCreateData;
      try { wfdCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!wfdCreateData || !wfdCreateData.workflowScope || !wfdCreateData.workflowName) {
        return json({ error: 'invalid_request' }, 400);
      }
      var newWfdId = crypto.randomUUID();
      var wfdNow = new Date().toISOString();
      var wfdApplicantRow = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      await env.DB.prepare(
        'INSERT INTO workflow_drafts (id, applicantId, applicantName, workflowScope, workflowName, title, fieldValuesJson, fileValuesJson, createdAt, updatedAt) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        newWfdId, authedUserId, (wfdApplicantRow && wfdApplicantRow.name) || '',
        wfdCreateData.workflowScope, wfdCreateData.workflowName, wfdCreateData.title || '',
        JSON.stringify(wfdCreateData.fieldValues && typeof wfdCreateData.fieldValues === 'object' ? wfdCreateData.fieldValues : {}),
        JSON.stringify(wfdCreateData.fileValues && typeof wfdCreateData.fileValues === 'object' ? wfdCreateData.fileValues : {}),
        wfdNow, wfdNow
      ).run();
      return json({ id: newWfdId });
    }
    if (request.method === 'PUT' && id) {
      var wfdRow = await env.DB.prepare('SELECT applicantId FROM workflow_drafts WHERE id = ?').bind(id).first();
      if (!wfdRow || wfdRow.applicantId !== authedUserId) return json({ error: 'not_found' }, 404);
      var wfdUpdateData;
      try { wfdUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!wfdUpdateData) return json({ error: 'invalid_request' }, 400);
      var wfdUpdateNow = new Date().toISOString();
      await env.DB.prepare(
        'UPDATE workflow_drafts SET title = ?, fieldValuesJson = ?, fileValuesJson = ?, updatedAt = ? WHERE id = ?'
      ).bind(
        wfdUpdateData.title || '',
        JSON.stringify(wfdUpdateData.fieldValues && typeof wfdUpdateData.fieldValues === 'object' ? wfdUpdateData.fieldValues : {}),
        JSON.stringify(wfdUpdateData.fileValues && typeof wfdUpdateData.fileValues === 'object' ? wfdUpdateData.fileValues : {}),
        wfdUpdateNow, id
      ).run();
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && id) {
      var wfdDelRow = await env.DB.prepare('SELECT applicantId FROM workflow_drafts WHERE id = ?').bind(id).first();
      if (!wfdDelRow || wfdDelRow.applicantId !== authedUserId) return json({ error: 'not_found' }, 404);
      await env.DB.prepare('DELETE FROM workflow_drafts WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'tasks') {
    if (request.method === 'GET' && !id) {
      var tasksResult = await env.DB.prepare('SELECT * FROM tasks ORDER BY createdAt DESC').all();
      return json((tasksResult.results || []).map(parseTaskRow));
    }
    /* タスクの編集・ステータス変更・削除は、依頼者・担当者・管理者のみ行える
     * ようにする（コードレビュー指摘5：関係のない社員が変更・削除できてしまう
     * 問題への対応）。閲覧・作成・一覧取得は従来どおり全社員可能。 */
    if ((request.method === 'PUT' || request.method === 'DELETE') && id) {
      var taskPermRow = await env.DB.prepare('SELECT requesterId, assigneeJson FROM tasks WHERE id = ?').bind(id).first();
      if (!taskPermRow) return json({ error: 'not_found' }, 404);
      var taskIsParty = taskPermRow.requesterId === authedUserId;
      if (!taskIsParty) {
        try {
          var taskAssigneeList = JSON.parse(taskPermRow.assigneeJson || '[]');
          taskIsParty = Array.isArray(taskAssigneeList) && taskAssigneeList.some(function (a) { return a && a.id === authedUserId; });
        } catch (e) { /* 不正なJSONは「関係者でない」扱い */ }
      }
      if (!taskIsParty && !(await isAdminUser(env, authedUserId))) {
        return json({ error: 'forbidden' }, 403);
      }
    }
    if (request.method === 'POST' && !id) {
      var taskData;
      try { taskData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!taskData || !String(taskData.title || '').trim()) {
        return json({ error: 'invalid_request' }, 400);
      }
      var taskAssigneeIds = Array.isArray(taskData.assigneeIds) ? taskData.assigneeIds.filter(Boolean) : [];
      var taskNamesById = await lookupUserNames(env, [authedUserId].concat(taskAssigneeIds));
      var taskAssignees = taskAssigneeIds.map(function (aid) {
        return { id: aid, name: taskNamesById[aid] || '' };
      });
      var newTaskId = crypto.randomUUID();
      var taskNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO tasks (id, title, content, dueDate, requesterId, requesterName, assigneeJson, fileNames, status, completedAt, createdAt, updatedAt) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        newTaskId,
        taskData.title || '',
        taskData.content || '',
        taskData.dueDate || null,
        authedUserId,
        taskNamesById[authedUserId] || '',
        JSON.stringify(taskAssignees),
        JSON.stringify(Array.isArray(taskData.fileNames) ? taskData.fileNames : []),
        '未完了', null, taskNow, taskNow
      ).run();
      await insertTaskHistory(env, newTaskId, authedUserId, taskNamesById[authedUserId] || '', 'created', 'タスクを作成しました。');
      var taskNotifyIds = taskAssigneeIds.filter(function (aid) { return aid !== authedUserId; });
      if (taskNotifyIds.length) {
        try {
          await sendPushToUsers(env, taskNotifyIds, {
            title: 'タスクが割り当てられました',
            body: (taskNamesById[authedUserId] || '担当者') + 'さんから「' + (taskData.title || 'タスク') + '」が割り当てられました。',
            url: '/?openTask=' + encodeURIComponent(newTaskId)
          });
        } catch (e) { /* プッシュ通知の失敗はタスク作成に影響させない */ }
        try {
          await createNotifications(
            env, taskNotifyIds, 'task_assigned',
            'あなたにタスクが依頼されました',
            (taskNamesById[authedUserId] || '担当者') + 'さんからの「' + (taskData.title || 'タスク') + '」',
            '/?openTask=' + encodeURIComponent(newTaskId)
          );
        } catch (e) { /* お知らせ記録の失敗はタスク作成に影響させない */ }
      }
      return json({ id: newTaskId });
    }
    if (request.method === 'PUT' && id) {
      var taskUpdateData;
      try { taskUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!taskUpdateData) return json({ error: 'invalid_request' }, 400);

      if (typeof taskUpdateData.title !== 'undefined') {
        /* 詳細画面からの編集（件名・内容・期限・担当者・添付ファイル）。
         * 更新前の内容を取得しておき、何の項目が変わったかを履歴に残す。 */
        if (!String(taskUpdateData.title || '').trim()) {
          return json({ error: 'invalid_request' }, 400);
        }
        var beforeTaskRow = await env.DB.prepare('SELECT title, content, dueDate, assigneeJson, fileNames FROM tasks WHERE id = ?').bind(id).first();
        var editAssigneeIds = Array.isArray(taskUpdateData.assigneeIds) ? taskUpdateData.assigneeIds.filter(Boolean) : [];
        var editNamesById = await lookupUserNames(env, [authedUserId].concat(editAssigneeIds));
        var editAssignees = editAssigneeIds.map(function (aid) {
          return { id: aid, name: editNamesById[aid] || '' };
        });
        var editNow = new Date().toISOString();
        await env.DB.prepare(
          'UPDATE tasks SET title = ?, content = ?, dueDate = ?, assigneeJson = ?, fileNames = ?, updatedAt = ? WHERE id = ?'
        ).bind(
          taskUpdateData.title || '',
          taskUpdateData.content || '',
          taskUpdateData.dueDate || null,
          JSON.stringify(editAssignees),
          JSON.stringify(Array.isArray(taskUpdateData.fileNames) ? taskUpdateData.fileNames : []),
          editNow,
          id
        ).run();
        if (beforeTaskRow) {
          var changedFields = [];
          if ((beforeTaskRow.title || '') !== (taskUpdateData.title || '')) changedFields.push('件名');
          if ((beforeTaskRow.content || '') !== (taskUpdateData.content || '')) changedFields.push('内容');
          if ((beforeTaskRow.dueDate || null) !== (taskUpdateData.dueDate || null)) changedFields.push('期限');
          if ((beforeTaskRow.assigneeJson || '[]') !== JSON.stringify(editAssignees)) changedFields.push('担当者');
          if ((beforeTaskRow.fileNames || '[]') !== JSON.stringify(Array.isArray(taskUpdateData.fileNames) ? taskUpdateData.fileNames : [])) changedFields.push('添付ファイル');
          var editDetail = changedFields.length ? (changedFields.join('・') + 'を変更しました。') : '内容を保存しました（変更なし）。';
          await insertTaskHistory(env, id, authedUserId, editNamesById[authedUserId] || '', 'edited', editDetail);
          /* 新しく担当者に加わった人だけへ通知する（既存の担当者へ編集のたびに
           * 再通知しないため、更新前の担当者リストと比較する）。 */
          var beforeAssigneeIds = [];
          try {
            var beforeAssigneeList = JSON.parse(beforeTaskRow.assigneeJson || '[]');
            if (Array.isArray(beforeAssigneeList)) beforeAssigneeIds = beforeAssigneeList.map(function (a) { return a.id; }).filter(Boolean);
          } catch (e) { /* 旧データの形式不正は無視する */ }
          var newlyAssignedIds = editAssigneeIds.filter(function (aid) {
            return aid !== authedUserId && beforeAssigneeIds.indexOf(aid) === -1;
          });
          if (newlyAssignedIds.length) {
            try {
              await sendPushToUsers(env, newlyAssignedIds, {
                title: 'タスクが割り当てられました',
                body: (editNamesById[authedUserId] || '担当者') + 'さんから「' + (taskUpdateData.title || 'タスク') + '」が割り当てられました。',
                url: '/?openTask=' + encodeURIComponent(id)
              });
            } catch (e) { /* プッシュ通知の失敗は編集処理に影響させない */ }
            try {
              await createNotifications(
                env, newlyAssignedIds, 'task_assigned',
                'あなたにタスクが依頼されました',
                (editNamesById[authedUserId] || '担当者') + 'さんからの「' + (taskUpdateData.title || 'タスク') + '」',
                '/?openTask=' + encodeURIComponent(id)
              );
            } catch (e) { /* お知らせ記録の失敗は編集処理に影響させない */ }
          }
        }
        return json({ ok: true });
      }

      if (taskUpdateData.status !== '完了' && taskUpdateData.status !== '未完了') {
        return json({ error: 'invalid_request' }, 400);
      }
      var taskBeforeStatusRow = await env.DB.prepare('SELECT title, requesterId FROM tasks WHERE id = ?').bind(id).first();
      var taskUpdateNow = new Date().toISOString();
      await env.DB.prepare('UPDATE tasks SET status = ?, completedAt = ?, updatedAt = ? WHERE id = ?')
        .bind(taskUpdateData.status, taskUpdateData.status === '完了' ? taskUpdateNow : null, taskUpdateNow, id).run();
      var statusActorNamesById = await lookupUserNames(env, [authedUserId]);
      await insertTaskHistory(env, id, authedUserId, statusActorNamesById[authedUserId] || '', 'status_changed', 'ステータスを「' + taskUpdateData.status + '」に変更しました。');
      /* タスクが完了にされた場合、依頼者本人（自分で完了にした場合は本人自身なので対象外）へ
       * 通知する。未完了への戻しでは通知しない（完了の取り消しは単なる修正操作のため）。 */
      if (taskUpdateData.status === '完了' && taskBeforeStatusRow && taskBeforeStatusRow.requesterId && taskBeforeStatusRow.requesterId !== authedUserId) {
        var taskDoneTitle = taskBeforeStatusRow.title || 'タスク';
        var taskDoneActorName = statusActorNamesById[authedUserId] || '担当者';
        try {
          await sendNotificationEmails(
            env, [taskBeforeStatusRow.requesterId],
            '【社内ポータル】タスク完了：' + taskDoneTitle,
            taskDoneActorName + 'さんが、あなたの依頼した「' + taskDoneTitle + '」を完了にしました。\n\n' +
            '社内ポータルの「タスク」からご確認いただけます。\n' +
            'https://eight-familia-portal.radixtestchime.workers.dev/',
            { type: 'task_completed' }
          );
        } catch (e) { /* 通知メールの失敗はステータス変更に影響させない */ }
        try {
          await sendPushToUsers(env, [taskBeforeStatusRow.requesterId], {
            title: 'タスクが完了されました',
            body: taskDoneActorName + 'さんが「' + taskDoneTitle + '」を完了にしました。',
            url: '/?openTask=' + encodeURIComponent(id)
          });
        } catch (e) { /* プッシュ通知の失敗はステータス変更に影響させない */ }
        try {
          await createNotifications(
            env, [taskBeforeStatusRow.requesterId], 'task_completed',
            'あなたの依頼したタスクが完了されました',
            taskDoneActorName + 'さんによる「' + taskDoneTitle + '」',
            '/?openTask=' + encodeURIComponent(id)
          );
        } catch (e) { /* お知らせ記録の失敗はステータス変更に影響させない */ }
      }
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && id) {
      await env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM task_history WHERE taskId = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'polls') {
    if (request.method === 'GET' && !id) {
      var myMemberRows = await env.DB.prepare('SELECT pollId FROM poll_members WHERE userId = ?').bind(authedUserId).all();
      var myMemberPollIds = (myMemberRows.results || []).map(function (r) { return r.pollId; });
      var toAnswer = [];
      if (myMemberPollIds.length) {
        var toAnswerPh = myMemberPollIds.map(function () { return '?'; }).join(', ');
        var toAnswerStmt = env.DB.prepare('SELECT * FROM polls WHERE id IN (' + toAnswerPh + ') ORDER BY createdAt DESC');
        var toAnswerResult = await toAnswerStmt.bind.apply(toAnswerStmt, myMemberPollIds).all();
        var myAnsRows = await env.DB.prepare('SELECT pollId FROM poll_answers WHERE userId = ?').bind(authedUserId).all();
        var answeredSet = {};
        (myAnsRows.results || []).forEach(function (r) { answeredSet[r.pollId] = true; });
        toAnswer = (toAnswerResult.results || []).map(function (r) {
          return {
            id: r.id, title: r.title, dueDate: r.dueDate, closed: !!r.closed || isPollDuePassed(r),
            fixedCandId: r.fixedCandId, createdAt: r.createdAt, creatorName: r.creatorName,
            myAnswered: !!answeredSet[r.id]
          };
        }).sort(function (a, b) {
          if (a.myAnswered !== b.myAnswered) return a.myAnswered ? 1 : -1;
          return (b.createdAt || '').localeCompare(a.createdAt || '');
        });
      }
      var mineResult = await env.DB.prepare('SELECT * FROM polls WHERE creatorId = ? ORDER BY createdAt DESC').bind(authedUserId).all();
      var mine = (mineResult.results || []).map(function (r) {
        return { id: r.id, title: r.title, dueDate: r.dueDate, closed: !!r.closed || isPollDuePassed(r), fixedCandId: r.fixedCandId, createdAt: r.createdAt };
      });
      return json({ toAnswer: toAnswer, mine: mine });
    }

    if (request.method === 'POST' && !id) {
      var pollCreateData;
      try { pollCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!pollCreateData || !String(pollCreateData.title || '').trim()) return json({ error: 'invalid_request' }, 400);
      var pcAskAttend = !!pollCreateData.askAttend;
      var pcCands = cleanPollCandsInput(pollCreateData.cands);
      var pcAskDates = !!pollCreateData.askDates && pcCands.length > 0;
      if (!pcAskAttend && !pcAskDates) return json({ error: 'invalid_request' }, 400);
      var pcAllUsersResult = await env.DB.prepare('SELECT id FROM users').all();
      var pcValidUserIds = (pcAllUsersResult.results || []).map(function (u) { return u.id; });
      var pcMemberIds = cleanPollMemberIdsInput(pollCreateData.memberIds, pcValidUserIds);
      var pcNamesById = await lookupUserNames(env, [authedUserId]);
      var pcId = crypto.randomUUID();
      var pcNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO polls (id, creatorId, creatorName, title, note, askAttend, askDates, dueDate, partner, replyTemplate, closed, fixedCandId, fixedEventId, createdAt, updatedAt) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)'
      ).bind(
        pcId, authedUserId, pcNamesById[authedUserId] || '',
        String(pollCreateData.title).trim().slice(0, 80),
        String(pollCreateData.note || '').slice(0, 1000),
        pcAskAttend ? 1 : 0, pcAskDates ? 1 : 0,
        (typeof pollCreateData.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pollCreateData.dueDate)) ? pollCreateData.dueDate : null,
        String(pollCreateData.partner || '').slice(0, 80),
        String(pollCreateData.replyTemplate || '').slice(0, 2000),
        pcNow, pcNow
      ).run();
      var pcStmts = pcCands.map(function (c) {
        return env.DB.prepare('INSERT INTO poll_cands (id, pollId, label, date, sort) VALUES (?, ?, ?, ?, ?)')
          .bind(c.id, pcId, c.label, c.date, c.sort);
      }).concat(pcMemberIds.map(function (uid) {
        return env.DB.prepare('INSERT INTO poll_members (pollId, userId) VALUES (?, ?)').bind(pcId, uid);
      }));
      if (pcStmts.length) await env.DB.batch(pcStmts);

      var pcNotifyIds = pcMemberIds.filter(function (uid) { return uid !== authedUserId; });
      if (pcNotifyIds.length) {
        try {
          await sendPushToUsers(env, pcNotifyIds, {
            title: '日程アンケートが届きました',
            body: (pcNamesById[authedUserId] || '担当者') + 'さんから「' + pollCreateData.title + '」の回答依頼が届いています。',
            url: '/?openPoll=' + encodeURIComponent(pcId)
          });
        } catch (e) { /* プッシュ通知の失敗は作成処理に影響させない */ }
        try {
          await createNotifications(
            env, pcNotifyIds, 'poll_created',
            '日程アンケートに回答してください',
            (pcNamesById[authedUserId] || '担当者') + 'さんからの「' + pollCreateData.title + '」',
            '/?openPoll=' + encodeURIComponent(pcId)
          );
        } catch (e) { /* お知らせ記録の失敗は作成処理に影響させない */ }
      }
      return json({ id: pcId });
    }

    if (!id) return json({ error: 'not_found' }, 404);
    var pollRow = await env.DB.prepare('SELECT * FROM polls WHERE id = ?').bind(id).first();
    if (!pollRow) return json({ error: 'not_found' }, 404);
    var pollIsAdmin2 = await isAdminUser(env, authedUserId);
    var pollIsOwnerOrAdmin = pollRow.creatorId === authedUserId || pollIsAdmin2;
    var pollSub = parts[3];

    if (request.method === 'GET' && !pollSub) {
      if (!(await canAccessPoll(env, pollRow, authedUserId, pollIsAdmin2))) return json({ error: 'forbidden' }, 403);
      var detail = await loadPollDetail(env, id);
      var pollOut = {
        id: detail.poll.id, title: detail.poll.title, note: detail.poll.note,
        askAttend: !!detail.poll.askAttend, askDates: !!detail.poll.askDates,
        dueDate: detail.poll.dueDate, closedManually: !!detail.poll.closed, duePassed: isPollDuePassed(detail.poll),
        closed: !!detail.poll.closed || isPollDuePassed(detail.poll),
        fixedCandId: detail.poll.fixedCandId, fixedEventId: detail.poll.fixedEventId,
        creatorId: detail.poll.creatorId, creatorName: detail.poll.creatorName,
        createdAt: detail.poll.createdAt, updatedAt: detail.poll.updatedAt
      };
      if (pollIsOwnerOrAdmin) {
        pollOut.partner = detail.poll.partner;
        pollOut.replyTemplate = detail.poll.replyTemplate;
      }
      var pollMyAnswer = detail.answers.filter(function (a) { return a.id === authedUserId; })[0] || null;
      return json({
        poll: pollOut, cands: detail.cands, members: detail.members, answers: detail.answers,
        isOwner: pollIsOwnerOrAdmin, myAnswer: pollMyAnswer
      });
    }

    if (request.method === 'PUT' && !pollSub) {
      if (!pollIsOwnerOrAdmin) return json({ error: 'forbidden' }, 403);
      var pollUpdateData;
      try { pollUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!pollUpdateData || !String(pollUpdateData.title || '').trim()) return json({ error: 'invalid_request' }, 400);
      var puAskAttend = !!pollUpdateData.askAttend;
      /* 設定を保存し直しても、文字が同じ候補は前と同じIDを使う（集まった○△×と決定を消さない）。
       * 送られてきたIDは、このアンケートの候補の物だけ受け付ける。 */
      var puOldCandsResult = await env.DB.prepare('SELECT id, label FROM poll_cands WHERE pollId = ?').bind(id).all();
      var puOldCands = puOldCandsResult.results || [];
      var puOldById = {};
      puOldCands.forEach(function (c) { puOldById[c.id] = c; });
      var puUsedIds = {};
      var puInCands = Array.isArray(pollUpdateData.cands) ? pollUpdateData.cands : [];
      var puLabelOf = function (c) { return String((c && c.label) || '').trim().slice(0, 60); };
      /* 1回目：送られてきたIDは、文字が前と同じ時だけ使う（日時を変えた候補は新しい候補として扱い、
       * その候補への○△×と決定は引き継がない＝古い日時の予定を残さない）。 */
      var puRawCands = puInCands.map(function (c) {
        var cc = { label: c && c.label, date: c && c.date, id: null };
        var old = (c && typeof c.id === 'string') ? puOldById[c.id] : null;
        if (old && !puUsedIds[old.id] && old.label === puLabelOf(c)) { cc.id = old.id; puUsedIds[old.id] = true; }
        return cc;
      });
      /* 2回目：IDの無い候補は、まだ使われていない同じ文字の候補のIDを引き継ぐ */
      puRawCands.forEach(function (cc) {
        if (cc.id) return;
        var lbl = puLabelOf(cc);
        var hit = puOldCands.filter(function (o) { return o.label === lbl && !puUsedIds[o.id]; })[0];
        if (hit) { cc.id = hit.id; puUsedIds[hit.id] = true; }
      });
      var puCands = cleanPollCandsInput(puRawCands);
      var puAskDates = !!pollUpdateData.askDates && puCands.length > 0;
      if (!puAskAttend && !puAskDates) return json({ error: 'invalid_request' }, 400);
      var puAllUsersResult = await env.DB.prepare('SELECT id FROM users').all();
      var puValidUserIds = (puAllUsersResult.results || []).map(function (u) { return u.id; });
      var puMemberIds = cleanPollMemberIdsInput(pollUpdateData.memberIds, puValidUserIds);
      var puNow = new Date().toISOString();
      var puOldMembersResult = await env.DB.prepare('SELECT userId FROM poll_members WHERE pollId = ?').bind(id).all();
      var puOldMemberIds = (puOldMembersResult.results || []).map(function (r) { return r.userId; });
      var puValidCandIds = {};
      puCands.forEach(function (c) { puValidCandIds[c.id] = true; });
      /* 決定済みの候補が、今回の保存で候補一覧から消えた場合は決定も取り消す
       * （消えた候補を指したfixedCandIdが残り続けないようにする）。 */
      var puNewFixedCandId = (pollRow.fixedCandId && puValidCandIds[pollRow.fixedCandId]) ? pollRow.fixedCandId : null;
      var puClosed = typeof pollUpdateData.closed === 'boolean' ? pollUpdateData.closed : !!pollRow.closed;

      var puUpdateStmt = env.DB.prepare(
        'UPDATE polls SET title = ?, note = ?, askAttend = ?, askDates = ?, dueDate = ?, partner = ?, replyTemplate = ?, closed = ?, fixedCandId = ?, updatedAt = ? WHERE id = ?'
      ).bind(
        String(pollUpdateData.title).trim().slice(0, 80),
        String(pollUpdateData.note || '').slice(0, 1000),
        puAskAttend ? 1 : 0, puAskDates ? 1 : 0,
        (typeof pollUpdateData.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pollUpdateData.dueDate)) ? pollUpdateData.dueDate : null,
        String(pollUpdateData.partner || '').slice(0, 80),
        String(pollUpdateData.replyTemplate || '').slice(0, 2000),
        puClosed ? 1 : 0, puNewFixedCandId,
        puNow, id
      );

      /* 候補日・答える人は、一旦すべて削除してから入れ直す。既存の投票(poll_answers)は
       * そのまま残し、消えた候補へのJSON上の投票は以後の集計では候補一覧に無いIDとして
       * 単に無視される（表示側は候補一覧にある物だけを数えるため）。 */
      /* 設定の更新・候補と答える人の入れ直しは1つのまとまりで行う（途中で失敗しても半端に消えない） */
      var puInsStmts = puCands.map(function (c) {
        return env.DB.prepare('INSERT INTO poll_cands (id, pollId, label, date, sort) VALUES (?, ?, ?, ?, ?)')
          .bind(c.id, id, c.label, c.date, c.sort);
      }).concat(puMemberIds.map(function (uid) {
        return env.DB.prepare('INSERT INTO poll_members (pollId, userId) VALUES (?, ?)').bind(id, uid);
      }));
      await env.DB.batch([
        puUpdateStmt,
        env.DB.prepare('DELETE FROM poll_cands WHERE pollId = ?').bind(id),
        env.DB.prepare('DELETE FROM poll_members WHERE pollId = ?').bind(id)
      ].concat(puInsStmts));

      /* 決定済みの日程を取り消す形になった場合は、連動して作っていたportal_eventsも削除する。 */
      var puGoogleDeleteFailed = false;
      if (pollRow.fixedEventId && !puNewFixedCandId) {
        var puOldEventRow = await env.DB.prepare('SELECT * FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).first();
        if (puOldEventRow) {
          try {
            var puDel = await syncPortalEventToGoogle(env, 'delete', puOldEventRow, []);
            if (googleDeleteLeftOver(puOldEventRow, puDel)) puGoogleDeleteFailed = true;
          } catch (e) { if (puOldEventRow.googleEventId) puGoogleDeleteFailed = true; }
          await env.DB.prepare('DELETE FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).run(); await cleanupEventSocial(env, [pollRow.fixedEventId]);
        }
        await env.DB.prepare('UPDATE polls SET fixedEventId = NULL WHERE id = ?').bind(id).run();
      }

      /* 決定が残っている時は、答える人・参加を聞くかの変更を、決めた予定の参加者にも反映する */
      var puSync = { updated: false, googleSync: 'none' };
      if (puNewFixedCandId && pollRow.fixedEventId) {
        var puPollAfter = Object.assign({}, pollRow, { askAttend: puAskAttend ? 1 : 0, fixedCandId: puNewFixedCandId });
        try { puSync = await refreshPollFixedEventParticipants(env, puPollAfter); } catch (e) { puSync = { updated: false, googleSync: 'failed' }; }
      }

      /* 途中で足した「答える人」には回答の依頼を、候補が変わった時は前からいる人に見直しの知らせを送る。
       * 受付を終えている（締切後・締め切り済み）時は送らない。 */
      var puPollTitle = String(pollUpdateData.title).trim().slice(0, 80);
      var puIsOpen = !puClosed && !isPollDuePassed({ dueDate: (typeof pollUpdateData.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pollUpdateData.dueDate)) ? pollUpdateData.dueDate : null });
      var puAddedIds = puMemberIds.filter(function (uid) { return puOldMemberIds.indexOf(uid) === -1 && uid !== authedUserId; });
      var puOldCandIdList = puOldCands.map(function (c) { return c.id; });
      var puNewCandIdList = puCands.map(function (c) { return c.id; });
      var puCandsChanged = puAskDates && (puOldCandIdList.length !== puNewCandIdList.length ||
        puNewCandIdList.some(function (cid) { return puOldCandIdList.indexOf(cid) === -1; }));
      var puStayIds = puMemberIds.filter(function (uid) { return puOldMemberIds.indexOf(uid) !== -1 && uid !== authedUserId; });
      var puCreatorName = pollRow.creatorName || '担当者';
      var puPollUrl = '/?openPoll=' + encodeURIComponent(id);
      if (puIsOpen && puAddedIds.length) {
        try {
          await sendPushToUsers(env, puAddedIds, {
            title: '日程アンケートが届きました',
            body: puCreatorName + 'さんから「' + puPollTitle + '」の回答依頼が届いています。',
            url: puPollUrl
          });
        } catch (e) { /* 通知の失敗は保存に影響させない */ }
        try {
          await createNotifications(env, puAddedIds, 'poll_created', '日程アンケートに回答してください',
            puCreatorName + 'さんからの「' + puPollTitle + '」', puPollUrl);
        } catch (e) { /* お知らせ記録の失敗は保存に影響させない */ }
      }
      if (puIsOpen && puCandsChanged && puStayIds.length) {
        try {
          await sendPushToUsers(env, puStayIds, {
            title: '日程アンケートの候補が変わりました',
            body: '「' + puPollTitle + '」の候補が変わりました。回答を見直してください。',
            url: puPollUrl
          });
        } catch (e) { /* 通知の失敗は保存に影響させない */ }
        try {
          await createNotifications(env, puStayIds, 'poll_cands_changed', '日程アンケートの候補が変わりました',
            '「' + puPollTitle + '」の回答を見直してください', puPollUrl);
        } catch (e) { /* お知らせ記録の失敗は保存に影響させない */ }
      }
      return json({
        ok: true, googleDeleteFailed: puGoogleDeleteFailed,
        fixedEventUpdated: puSync.updated, googleSync: puSync.googleSync,
        notifiedNew: puIsOpen ? puAddedIds.length : 0,
        notifiedCandsChanged: (puIsOpen && puCandsChanged) ? puStayIds.length : 0
      });
    }

    if (request.method === 'DELETE' && !pollSub) {
      if (!pollIsOwnerOrAdmin) return json({ error: 'forbidden' }, 403);
      var delPollGoogleFailed = false;
      if (pollRow.fixedEventId) {
        var delOldEventRow = await env.DB.prepare('SELECT * FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).first();
        if (delOldEventRow) {
          try {
            var delPollDel = await syncPortalEventToGoogle(env, 'delete', delOldEventRow, []);
            if (googleDeleteLeftOver(delOldEventRow, delPollDel)) delPollGoogleFailed = true;
          } catch (e) { if (delOldEventRow.googleEventId) delPollGoogleFailed = true; }
          await env.DB.prepare('DELETE FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).run(); await cleanupEventSocial(env, [pollRow.fixedEventId]);
        }
      }
      await env.DB.batch([
        env.DB.prepare('DELETE FROM poll_answers WHERE pollId = ?').bind(id),
        env.DB.prepare('DELETE FROM poll_members WHERE pollId = ?').bind(id),
        env.DB.prepare('DELETE FROM poll_cands WHERE pollId = ?').bind(id),
        env.DB.prepare('DELETE FROM polls WHERE id = ?').bind(id)
      ]);
      return json({ ok: true, googleDeleteFailed: delPollGoogleFailed });
    }

    if (request.method === 'PUT' && pollSub === 'answer') {
      if (!(await canAccessPoll(env, pollRow, authedUserId, pollIsAdmin2))) return json({ error: 'forbidden' }, 403);
      if (isPollClosedNow(pollRow)) return json({ error: 'closed' }, 409);
      var ansData;
      try { ansData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!ansData) return json({ error: 'invalid_request' }, 400);
      var ansAttend = null;
      if (pollRow.askAttend && ansData.attend !== null && typeof ansData.attend !== 'undefined') {
        if (POLL_ATTEND_VALUES.indexOf(ansData.attend) === -1) return json({ error: 'invalid_request' }, 400);
        ansAttend = ansData.attend;
      }
      var ansCandsResult = await env.DB.prepare('SELECT id FROM poll_cands WHERE pollId = ?').bind(id).all();
      var ansValidCandIds = {};
      (ansCandsResult.results || []).forEach(function (c) { ansValidCandIds[c.id] = true; });
      var ansDates = {};
      if (pollRow.askDates && ansData.dates && typeof ansData.dates === 'object') {
        Object.keys(ansData.dates).forEach(function (cid) {
          var v = ansData.dates[cid];
          if (ansValidCandIds[cid] && POLL_DATE_VOTE_VALUES.indexOf(v) !== -1) ansDates[cid] = v;
        });
      }
      var ansComment = String(ansData.comment || '').slice(0, 300);
      var ansNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO poll_answers (pollId, userId, attend, dates, comment, updatedAt) VALUES (?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(pollId, userId) DO UPDATE SET attend = excluded.attend, dates = excluded.dates, comment = excluded.comment, updatedAt = excluded.updatedAt'
      ).bind(id, authedUserId, ansAttend, JSON.stringify(ansDates), ansComment, ansNow).run();
      var ansSync;
      try { ansSync = await refreshPollFixedEventParticipants(env, pollRow); } catch (e) { ansSync = { updated: false, googleSync: 'failed' }; }
      return json({ ok: true, fixedEventUpdated: ansSync.updated, googleSync: ansSync.googleSync });
    }

    if (request.method === 'DELETE' && pollSub === 'answer') {
      if (!(await canAccessPoll(env, pollRow, authedUserId, pollIsAdmin2))) return json({ error: 'forbidden' }, 403);
      /* 締切後・受付終了後は、回答の取り消しもできない（回答の送信と同じ扱い） */
      if (isPollClosedNow(pollRow)) return json({ error: 'closed' }, 409);
      await env.DB.prepare('DELETE FROM poll_answers WHERE pollId = ? AND userId = ?').bind(id, authedUserId).run();
      var delAnsSync;
      try { delAnsSync = await refreshPollFixedEventParticipants(env, pollRow); } catch (e) { delAnsSync = { updated: false, googleSync: 'failed' }; }
      return json({ ok: true, fixedEventUpdated: delAnsSync.updated, googleSync: delAnsSync.googleSync });
    }

    if (request.method === 'POST' && pollSub === 'fix') {
      if (!pollIsOwnerOrAdmin) return json({ error: 'forbidden' }, 403);
      var fixData;
      try { fixData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var fixCandId = (fixData && typeof fixData.candId === 'string' && fixData.candId) ? fixData.candId : null;

      if (!fixCandId) {
        var fuGoogleDeleteFailed = false;
        if (pollRow.fixedEventId) {
          var fuEventRow = await env.DB.prepare('SELECT * FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).first();
          if (fuEventRow) {
            try {
              var fuDel = await syncPortalEventToGoogle(env, 'delete', fuEventRow, []);
              if (googleDeleteLeftOver(fuEventRow, fuDel)) fuGoogleDeleteFailed = true;
            } catch (e) { if (fuEventRow.googleEventId) fuGoogleDeleteFailed = true; }
            await env.DB.prepare('DELETE FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).run(); await cleanupEventSocial(env, [pollRow.fixedEventId]);
          }
        }
        await env.DB.prepare('UPDATE polls SET fixedCandId = NULL, fixedEventId = NULL, updatedAt = ? WHERE id = ?')
          .bind(new Date().toISOString(), id).run();
        return json({ ok: true, fixedCandId: null, googleDeleteFailed: fuGoogleDeleteFailed });
      }

      var fixCandRow = await env.DB.prepare('SELECT * FROM poll_cands WHERE id = ? AND pollId = ?').bind(fixCandId, id).first();
      if (!fixCandRow) return json({ error: 'not_found' }, 404);
      if (!fixCandRow.date) return json({ error: 'no_date' }, 400);
      /* 同じ枠で決定済みなら何もしない（連打や再送で予定・通知を二重にしない） */
      if (pollRow.fixedCandId === fixCandId && pollRow.fixedEventId) {
        return json({ ok: true, fixedCandId: fixCandId, fixedEventId: pollRow.fixedEventId, unchanged: true });
      }
      /* 時刻の確認は、前の予定を消すより先に済ませる（失敗した時に元の予定を残すため） */
      var fixTime = parsePollCandTimeRange(fixCandRow.label);
      var fixStart = fixTime ? fixTime.startTime : null;
      var fixEnd = fixTime ? (fixTime.endTime || addOneHourHHMM(fixTime.startTime)) : null;
      if (fixTime && !fixTime.endTime && fixEnd <= fixStart) fixEnd = '23:59';
      if (fixTime && (fixTime.bad || fixEnd <= fixStart)) return json({ error: 'bad_time' }, 400);

      /* 既に決定済みの予定があれば、先に消してから作り直す（決め直しても二重に作らない）。 */
      var fixGoogleDeleteFailed = false;
      if (pollRow.fixedEventId) {
        var fuPrevEventRow = await env.DB.prepare('SELECT * FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).first();
        if (fuPrevEventRow) {
          try {
            var fuPrevDel = await syncPortalEventToGoogle(env, 'delete', fuPrevEventRow, []);
            if (googleDeleteLeftOver(fuPrevEventRow, fuPrevDel)) fixGoogleDeleteFailed = true;
          } catch (e) { if (fuPrevEventRow.googleEventId) fixGoogleDeleteFailed = true; }
          await env.DB.prepare('DELETE FROM portal_events WHERE id = ?').bind(pollRow.fixedEventId).run(); await cleanupEventSocial(env, [pollRow.fixedEventId]);
        }
      }

      /* 予定に入れるのは、今の「答える人」のうち、参加と答え（参加を聞く時）、決めた枠に×を付けていない人。 */
      var fixCalc = await computePollFixParticipants(env, pollRow, fixCandId);
      var fixUniqueIds = fixCalc.ids;
      var fixNamesById = fixCalc.namesById;
      var fixParticipants = fixCalc.participants;

      var fixMemo = '日程アンケート「' + pollRow.title + '」で決定した日程です。';
      var fixAllDay = !fixTime;
      var fixWhenText = fixCandRow.label || fixCandRow.date;
      var fixEventRowForGoogle = {
        creatorId: pollRow.creatorId, googleEventId: null, title: pollRow.title,
        eventDate: fixCandRow.date, startTime: fixStart, endTime: fixEnd, allDay: fixAllDay,
        location: '', memo: fixMemo
      };
      var fixEmails = await lookupUserEmails(env, fixUniqueIds.filter(function (pid) { return pid !== pollRow.creatorId; }));
      var fixGoogleEventId = null;
      var fixGoogleSync = 'failed';
      try {
        var fixSyncResult = await syncPortalEventToGoogle(env, 'create', fixEventRowForGoogle, fixEmails);
        fixGoogleEventId = fixSyncResult.googleEventId || null;
        fixGoogleSync = fixSyncResult.synced ? 'ok' : (fixSyncResult.reason || 'failed');
      } catch (e) { /* ベストエフォート：失敗してもポータル内の決定は続行する（失敗したことは画面に返す） */ }

      var fixEventId = crypto.randomUUID();
      var fixNow = new Date().toISOString();
      var fixCols = ['id', 'title', 'eventDate', 'startTime', 'endTime', 'allDay', 'location', 'memo', 'isPrivate', 'tag', 'seriesId',
        'creatorId', 'creatorName', 'participantsJson', 'createdAt', 'updatedAt'];
      var fixInsertSql = 'INSERT INTO portal_events (' + fixCols.join(', ') + ') VALUES (' + fixCols.map(function () { return '?'; }).join(', ') + ')';
      await env.DB.prepare(fixInsertSql).bind(
        fixEventId, pollRow.title, fixCandRow.date, fixStart, fixEnd, fixAllDay ? 1 : 0, '', fixMemo, 0, null, null,
        pollRow.creatorId, pollRow.creatorName || fixNamesById[pollRow.creatorId] || '', JSON.stringify(fixParticipants), fixNow, fixNow
      ).run();
      if (fixGoogleEventId) {
        await env.DB.prepare('UPDATE portal_events SET googleEventId = ? WHERE id = ?').bind(fixGoogleEventId, fixEventId).run();
      }

      await env.DB.prepare('UPDATE polls SET fixedCandId = ?, fixedEventId = ?, updatedAt = ? WHERE id = ?')
        .bind(fixCandId, fixEventId, fixNow, id).run();

      /* 決まったことを、答える人全員へ知らせる（自分自身は除く）。 */
      var fixAllMembersResult = await env.DB.prepare('SELECT userId FROM poll_members WHERE pollId = ?').bind(id).all();
      var fixNotifyIds = (fixAllMembersResult.results || []).map(function (r) { return r.userId; })
        .filter(function (uid) { return uid !== authedUserId; });
      if (fixNotifyIds.length) {
        try {
          await sendPushToUsers(env, fixNotifyIds, {
            title: '日程アンケートの日程が決まりました',
            body: '「' + pollRow.title + '」は ' + fixWhenText + ' に決まりました。',
            url: '/?openPoll=' + encodeURIComponent(id)
          });
        } catch (e) { /* プッシュ通知の失敗は日程決定に影響させない */ }
        try {
          await createNotifications(
            env, fixNotifyIds, 'poll_fixed',
            '日程アンケートの日程が決まりました',
            '「' + pollRow.title + '」は ' + fixWhenText + ' に決まりました。',
            '/?openPoll=' + encodeURIComponent(id)
          );
        } catch (e) { /* お知らせ記録の失敗は日程決定に影響させない */ }
      }

      return json({ ok: true, fixedCandId: fixCandId, fixedEventId: fixEventId, googleSync: fixGoogleSync, googleDeleteFailed: fixGoogleDeleteFailed });
    }

    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'task-history' && request.method === 'GET' && !id) {
    var thUrl = new URL(request.url);
    var thTaskId = thUrl.searchParams.get('taskId');
    if (!thTaskId) return json({ error: 'invalid_request' }, 400);
    var thResult = await env.DB.prepare('SELECT * FROM task_history WHERE taskId = ? ORDER BY createdAt ASC').bind(thTaskId).all();
    return json(thResult.results || []);
  }

  if (resource === 'push-public-key' && request.method === 'GET' && !id) {
    /* フロントエンドがプッシュ購読（PushManager.subscribe）を行う際に必要な
     * VAPID公開鍵。秘密鍵とは違い公開して問題ない値のため、通常のvarsで保持している。
     * 未設定（まだ秘密鍵の準備ができていない等）の間は null を返し、
     * フロントエンド側は「通知を受け取る」UIを表示しない。 */
    return json({ key: env.VAPID_PUBLIC_KEY || null });
  }

  if (resource === 'push-subscriptions') {
    if (request.method === 'POST' && !id) {
      /* ブラウザのPushManager.subscribe()が返す購読情報を保存する。
       * 同じ端末・ブラウザから再度購読した場合（endpointが同じ）は、
       * 既存の行を新しい内容で上書きする。 */
      var pushSubData;
      try { pushSubData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!pushSubData || !pushSubData.endpoint || !pushSubData.keys || !pushSubData.keys.p256dh || !pushSubData.keys.auth) {
        return json({ error: 'invalid_request' }, 400);
      }
      var pushSubNow = new Date().toISOString();
      try {
        await env.DB.prepare(
          'INSERT INTO push_subscriptions (id, userId, endpoint, p256dh, auth, userAgent, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
          'ON CONFLICT(endpoint) DO UPDATE SET userId = excluded.userId, p256dh = excluded.p256dh, auth = excluded.auth, userAgent = excluded.userAgent, createdAt = excluded.createdAt'
        ).bind(
          crypto.randomUUID(), authedUserId, pushSubData.endpoint,
          pushSubData.keys.p256dh, pushSubData.keys.auth,
          pushSubData.userAgent || null, pushSubNow
        ).run();
      } catch (e) {
        return json({ error: 'save_failed' }, 500);
      }
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && !id) {
      /* 「通知を受け取らない」への切り替え時に、その端末の購読だけを削除する
       * （endpointをクエリ文字列で指定。本人の購読のみ削除できるようuserIdで絞る）。 */
      var pushUnsubUrl = new URL(request.url);
      var pushUnsubEndpoint = pushUnsubUrl.searchParams.get('endpoint');
      if (!pushUnsubEndpoint) return json({ error: 'invalid_request' }, 400);
      await env.DB.prepare('DELETE FROM push_subscriptions WHERE userId = ? AND endpoint = ?')
        .bind(authedUserId, pushUnsubEndpoint).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'push-test' && request.method === 'POST' && !id) {
    /* 設定画面の「テスト通知を送信」ボタン用。自分自身の購読済み端末すべてへ
     * テスト通知を送る（VAPIDキー未設定の間はsendPushToUsersが何もせず終了する）。 */
    await sendPushToUsers(env, [authedUserId], {
      title: 'テスト通知',
      body: 'これはポータルからのテスト通知です。この通知が届いていればプッシュ通知の設定は正常です。',
      url: '/'
    });
    return json({ ok: true });
  }

  if (resource === 'email-notif-test' && request.method === 'POST' && !id) {
    /* 設定画面の「テストメールを送信」ボタン用。本番でResendの設定（APIキー・
     * 送信元ドメイン）が有効になっているかを本人がその場で確認できるよう、
     * push-testと異なりここでは成功／失敗を理由付きで返す。 */
    var emailTestResult = await sendTestEmailToUser(env, authedUserId);
    return json(emailTestResult);
  }

  if (resource === 'notifications') {
    /* ユーザーチップ横の「新着お知らせ」一覧。本人の分だけ取得・既読化できる
     * （他人の通知IDを指定されても自分のものしか操作できないよう、常にuserIdで絞る）。 */
    if (request.method === 'GET' && !id) {
      var notifListResult = await env.DB.prepare(
        'SELECT * FROM notifications WHERE userId = ? ORDER BY createdAt DESC LIMIT 50'
      ).bind(authedUserId).all();
      var notifRows = notifListResult.results || [];
      var notifUnreadResult = await env.DB.prepare(
        'SELECT COUNT(*) AS c FROM notifications WHERE userId = ? AND isRead = 0'
      ).bind(authedUserId).first();
      return json({
        notifications: notifRows,
        unreadCount: (notifUnreadResult && notifUnreadResult.c) || 0
      });
    }
    if (request.method === 'PUT' && id) {
      /* 個別の通知を既読にする（一覧の1件をクリックして開いた時など）。 */
      await env.DB.prepare('UPDATE notifications SET isRead = 1 WHERE id = ? AND userId = ?')
        .bind(id, authedUserId).run();
      return json({ ok: true });
    }
    if (request.method === 'PUT' && !id) {
      /* 一覧をまとめて既読にする（お知らせパネルを開いた時など）。 */
      await env.DB.prepare('UPDATE notifications SET isRead = 1 WHERE userId = ? AND isRead = 0')
        .bind(authedUserId).run();
      return json({ ok: true });
    }
    /* 2026-12-14 確認したお知らせを本人が「✖」で消せるようにする（自分の分だけ）。 */
    if (request.method === 'DELETE' && id) {
      await env.DB.prepare('DELETE FROM notifications WHERE id = ? AND userId = ?')
        .bind(id, authedUserId).run();
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && !id) {
      await env.DB.prepare('DELETE FROM notifications WHERE userId = ?')
        .bind(authedUserId).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'workflow-route-defaults') {
    /* 各ワークフロー種別（通勤届・住所届は固定キー 'commute'、それ以外は
     * 「scope||name」）ごとに、申請経路（承認者1・承認者2（全員）・最終承認者）の
     * 初期値を一括で設定・保存しておくためのマスタ。管理者メニューから
     * 誰か1人が設定すれば、以後その種類の申請画面を開いた全員に同じ初期値が
     * 反映される（申請者はその場で個別に変更することもできる）。 */
    if (request.method === 'GET' && !id) {
      var wrdListResult = await env.DB.prepare('SELECT * FROM workflow_route_defaults').all();
      return json((wrdListResult.results || []).map(function (r) {
        var approver2Ids;
        try { approver2Ids = JSON.parse(r.approver2Json || '[]'); } catch (e) { approver2Ids = []; }
        if (!Array.isArray(approver2Ids)) approver2Ids = [];
        var confirmerIds;
        try { confirmerIds = JSON.parse(r.confirmerJson || '[]'); } catch (e) { confirmerIds = []; }
        if (!Array.isArray(confirmerIds)) confirmerIds = [];
        return {
          key: r.key, approver1Id: r.approver1Id || null, approver2Ids: approver2Ids,
          finalApproverId: r.finalApproverId || null, confirmerIds: confirmerIds,
          updatedBy: r.updatedBy, updatedAt: r.updatedAt
        };
      }));
    }
    if (request.method === 'PUT' && id) {
      /* 設定は「管理者メニューから」行う想定（上のコメント参照）だが、これまでは
       * 実際には管理者でなくても誰でも変更できてしまっていた（コードレビュー
       * 指摘5）。管理者のみに制限する。 */
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var wrdData;
      try { wrdData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!wrdData) return json({ error: 'invalid_request' }, 400);
      var wrdApprover2Ids = Array.isArray(wrdData.approver2Ids) ? wrdData.approver2Ids.filter(Boolean) : [];
      var wrdConfirmerIds = Array.isArray(wrdData.confirmerIds) ? wrdData.confirmerIds.filter(Boolean) : [];
      var wrdNow = new Date().toISOString();
      var wrdUpdaterRow = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      await env.DB.prepare(
        'INSERT INTO workflow_route_defaults (key, approver1Id, approver2Json, finalApproverId, confirmerJson, updatedBy, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(key) DO UPDATE SET approver1Id = excluded.approver1Id, approver2Json = excluded.approver2Json, finalApproverId = excluded.finalApproverId, confirmerJson = excluded.confirmerJson, updatedBy = excluded.updatedBy, updatedAt = excluded.updatedAt'
      ).bind(id, wrdData.approver1Id || null, JSON.stringify(wrdApprover2Ids), wrdData.finalApproverId || null, JSON.stringify(wrdConfirmerIds), (wrdUpdaterRow && wrdUpdaterRow.name) || '', wrdNow).run();
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      await env.DB.prepare('DELETE FROM workflow_route_defaults WHERE key = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'shared-quick-links') {
    /* 「よく使うリンク」：全員が同じ内容を見る共通1件のマスタ（id='default'）。
     * 閲覧は全員可能だが、保存（PUT。表示名の変更を含む）は管理者のみ
     * （ここでroleを確認する。個人で追加するリンクは別途 users.quickLinks
     * 側で本人のみが編集するため、ここでは扱わない）。 */
    if (request.method === 'GET') {
      var sqlRow = await env.DB.prepare('SELECT * FROM shared_quick_links WHERE id = ?').bind('default').first();
      return json({
        linksJson: (sqlRow && sqlRow.linksJson) || null,
        updatedBy: sqlRow ? sqlRow.updatedBy : null,
        updatedAt: sqlRow ? sqlRow.updatedAt : null
      });
    }
    if (request.method === 'PUT') {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var sqlData;
      try { sqlData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!sqlData || typeof sqlData.linksJson !== 'string') return json({ error: 'invalid_request' }, 400);
      var sqlOwnerRow = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      var sqlNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO shared_quick_links (id, linksJson, updatedBy, updatedAt) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET linksJson = excluded.linksJson, updatedBy = excluded.updatedBy, updatedAt = excluded.updatedAt'
      ).bind('default', sqlData.linksJson, (sqlOwnerRow && sqlOwnerRow.name) || '', sqlNow).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'participant-groups') {
    /* 予定作成時の「参加者」欄にある一括選択ボタン（全社・営業部・業務部等）に加え、
     * ユーザーが自由に名前とメンバーを決めて追加できる独自のグループタブ。
     * shared-quick-links と同じ考え方で、全員が同じ内容を見る共通1件のマスタ
     * （id='default'）として配列をまるごとJSONで保存する。承認フローのような
     * 重要な設定ではなく単なる入力補助のため、閲覧・追加・削除は管理者に限らず
     * 全員が行える（isAdminUserのチェックをあえて行わない）。 */
    if (request.method === 'GET') {
      var pgRow = await env.DB.prepare('SELECT * FROM participant_groups WHERE id = ?').bind('default').first();
      return json({
        groupsJson: (pgRow && pgRow.groupsJson) || null,
        updatedBy: pgRow ? pgRow.updatedBy : null,
        updatedAt: pgRow ? pgRow.updatedAt : null
      });
    }
    if (request.method === 'PUT') {
      var pgData;
      try { pgData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!pgData || typeof pgData.groupsJson !== 'string') return json({ error: 'invalid_request' }, 400);
      var pgOwnerRow = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      var pgNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO participant_groups (id, groupsJson, updatedBy, updatedAt) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET groupsJson = excluded.groupsJson, updatedBy = excluded.updatedBy, updatedAt = excluded.updatedAt'
      ).bind('default', pgData.groupsJson, (pgOwnerRow && pgOwnerRow.name) || '', pgNow).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'financial-institutions') {
    /* 金融機関情報：各金融機関の融資条件を比較できる表。shared-quick-links と
     * 同じ考え方で、全員が同じ内容を見る共通1件のマスタ（id='default'）として
     * JSONをまるごと保存する。閲覧は全員可能だが、保存（PUT）は管理者のみ
     * （ここでroleを確認する）。 */
    if (request.method === 'GET') {
      var finRow = await env.DB.prepare('SELECT * FROM financial_institutions WHERE id = ?').bind('default').first();
      return json({
        dataJson: (finRow && finRow.dataJson) || null,
        updatedBy: finRow ? finRow.updatedBy : null,
        updatedAt: finRow ? finRow.updatedAt : null
      });
    }
    if (request.method === 'PUT') {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var finData;
      try { finData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!finData || typeof finData.dataJson !== 'string') return json({ error: 'invalid_request' }, 400);
      var finOwnerRow = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      var finNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO financial_institutions (id, dataJson, updatedBy, updatedAt) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET dataJson = excluded.dataJson, updatedBy = excluded.updatedBy, updatedAt = excluded.updatedAt'
      ).bind('default', finData.dataJson, (finOwnerRow && finOwnerRow.name) || '', finNow).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'spreadsheet-links') {
    /* 共有スプレッドシート：「よく使うリンク」の「共有スプレッドシート」を
     * 開いたときに、直接1つのシートへ飛ばず「リード用」「商談用」のように
     * 複数の候補から選べるようにするための一覧。financial-institutions と
     * 同じ考え方で、全員が同じ内容を見る共通1件のマスタ（id='default'）として
     * JSONをまるごと保存する。閲覧は全員可能だが、保存（PUT）は管理者のみ
     * （ここでroleを確認する）。 */
    if (request.method === 'GET') {
      var sslRow = await env.DB.prepare('SELECT * FROM shared_spreadsheet_links WHERE id = ?').bind('default').first();
      return json({
        dataJson: (sslRow && sslRow.dataJson) || null,
        updatedBy: sslRow ? sslRow.updatedBy : null,
        updatedAt: sslRow ? sslRow.updatedAt : null
      });
    }
    if (request.method === 'PUT') {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var sslData;
      try { sslData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!sslData || typeof sslData.dataJson !== 'string') return json({ error: 'invalid_request' }, 400);
      var sslOwnerRow = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      var sslNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO shared_spreadsheet_links (id, dataJson, updatedBy, updatedAt) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET dataJson = excluded.dataJson, updatedBy = excluded.updatedBy, updatedAt = excluded.updatedAt'
      ).bind('default', sslData.dataJson, (sslOwnerRow && sslOwnerRow.name) || '', sslNow).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'wiki-folders') {
    /* 社内Wiki：フォルダの作成・削除は管理者のみ（ここでroleを確認する）。
     * 一覧の閲覧は全員可能。 */
    if (request.method === 'GET' && !id) {
      var wfolResult = await env.DB.prepare('SELECT * FROM wiki_folders ORDER BY name ASC').all();
      return json(wfolResult.results || []);
    }
    if (request.method === 'POST' && !id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var wfolData;
      try { wfolData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var wfolName = wfolData && String(wfolData.name || '').trim();
      if (!wfolName) return json({ error: 'invalid_request' }, 400);
      var wfolOwnerRow = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      var wfolNewId = crypto.randomUUID();
      var wfolNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO wiki_folders (id, name, createdBy, createdByName, createdAt) VALUES (?, ?, ?, ?, ?)'
      ).bind(wfolNewId, wfolName, authedUserId, (wfolOwnerRow && wfolOwnerRow.name) || '', wfolNow).run();
      return json({ id: wfolNewId });
    }
    if (request.method === 'DELETE' && id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var wfolFilesResult = await env.DB.prepare('SELECT id FROM wiki_files WHERE folderId = ?').bind(id).all();
      var wfolFiles = wfolFilesResult.results || [];
      for (var wfolI = 0; wfolI < wfolFiles.length; wfolI++) {
        await env.MYOSOKU_BUCKET.delete('wiki/' + wfolFiles[wfolI].id);
      }
      await env.DB.prepare('DELETE FROM wiki_files WHERE folderId = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM wiki_folders WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'event-social' && request.method === 'GET' && id) {
    await ensureSocialSchema(env);
    var esEv = await loadVisibleEvent(env, id, authedUserId);
    if (!esEv) return json({ error: 'not_found' }, 404);
    var esCom = await env.DB.prepare('SELECT id, authorId, authorName, body, createdAt FROM event_comments WHERE eventId = ? ORDER BY createdAt').bind(id).all();
    var esFiles = await env.DB.prepare('SELECT id, fileName, size, contentType, uploadedBy, uploadedByName, createdAt FROM event_files WHERE eventId = ? ORDER BY createdAt').bind(id).all();
    return json({ comments: esCom.results || [], files: esFiles.results || [], likes: await likeSummary(env, 'event', id, authedUserId), creatorId: esEv.creatorId });
  }
  if (resource === 'event-comments') {
    await ensureSocialSchema(env);
    if (request.method === 'POST' && !id) {
      var ecData;
      try { ecData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var ecBody = String((ecData && ecData.body) || '').trim();
      if (!ecBody) return json({ error: 'body_required' }, 400);
      if (ecBody.length > 5000) return json({ error: 'too_long' }, 400);
      var ecEv = await loadVisibleEvent(env, String(ecData.eventId || ''), authedUserId);
      if (!ecEv) return json({ error: 'not_found' }, 404);
      var ecMe = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      var ecName = (ecMe && ecMe.name) || '';
      var ecId = crypto.randomUUID();
      await env.DB.prepare('INSERT INTO event_comments (id, eventId, authorId, authorName, body, createdAt) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(ecId, ecEv.id, authedUserId, ecName, ecBody, new Date().toISOString()).run();
      /* 作った人と参加者に知らせる（書いた本人は除く）。メールは送らず、ポータルの新着お知らせだけ */
      var ecTo = [ecEv.creatorId].concat(ecEv.participants.map(function (p) { return p.id; }))
        .filter(function (u, i, a) { return u && u !== authedUserId && a.indexOf(u) === i; });
      try {
        await createNotifications(env, ecTo, 'event_comment', '予定にコメントがありました',
          ecName + 'さん：「' + (ecEv.title || '') + '」（' + ecEv.eventDate + '）\n' + ecBody.slice(0, 120), '/');
      } catch (e) { /* お知らせの失敗はコメントに影響させない */ }
      return json({ id: ecId });
    }
    if (request.method === 'DELETE' && id) {
      var ecRow = await env.DB.prepare('SELECT authorId FROM event_comments WHERE id = ?').bind(id).first();
      if (!ecRow) return json({ error: 'not_found' }, 404);
      if (ecRow.authorId !== authedUserId && !(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      await env.DB.prepare('DELETE FROM event_comments WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }
  if (resource === 'event-files') {
    await ensureSocialSchema(env);
    if (request.method === 'POST' && !id) {
      var efForm;
      try { efForm = await request.formData(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var efFile = efForm.get('file');
      if (!efFile || typeof efFile.arrayBuffer !== 'function') return json({ error: 'no_file' }, 400);
      if ((efFile.size || 0) > 50 * 1024 * 1024) return json({ error: 'file_too_large' }, 400);
      var efEv = await loadVisibleEvent(env, String(efForm.get('eventId') || ''), authedUserId);
      if (!efEv) return json({ error: 'not_found' }, 404);
      var efCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM event_files WHERE eventId = ?').bind(efEv.id).first();
      if (efCount && efCount.n >= 20) return json({ error: 'too_many_files' }, 400);
      var efMe = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      var efId = crypto.randomUUID();
      var efType = efFile.type || 'application/octet-stream';
      await env.MYOSOKU_BUCKET.put('eventfile/' + efId, efFile.stream(), { httpMetadata: { contentType: efType }, customMetadata: { fileName: efFile.name || 'ファイル', uploadedBy: authedUserId } });
      await env.DB.prepare('INSERT INTO event_files (id, eventId, fileName, size, contentType, uploadedBy, uploadedByName, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(efId, efEv.id, String(efFile.name || 'ファイル').slice(0, 200), efFile.size || 0, efType.slice(0, 120), authedUserId, (efMe && efMe.name) || '', new Date().toISOString()).run();
      return json({ id: efId });
    }
    if (request.method === 'DELETE' && id) {
      var efRow = await env.DB.prepare('SELECT f.uploadedBy, e.creatorId FROM event_files f LEFT JOIN portal_events e ON e.id = f.eventId WHERE f.id = ?').bind(id).first();
      if (!efRow) return json({ error: 'not_found' }, 404);
      if (efRow.uploadedBy !== authedUserId && efRow.creatorId !== authedUserId && !(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      await env.DB.prepare('DELETE FROM event_files WHERE id = ?').bind(id).run();
      try { await env.MYOSOKU_BUCKET.delete('eventfile/' + id); } catch (e) { /* 実体が消せなくても記録は消す */ }
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }
  if (resource === 'likes' && request.method === 'POST' && !id) {
    /* いいね！の付け外し（押すたびに切り替え）。予定と掲示に使う */
    await ensureSocialSchema(env);
    var lkData;
    try { lkData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
    var lkType = String((lkData && lkData.targetType) || ''), lkId = String((lkData && lkData.targetId) || '');
    if (lkType === 'event') {
      if (!(await loadVisibleEvent(env, lkId, authedUserId))) return json({ error: 'not_found' }, 404);
    } else if (lkType === 'bulletin') {
      await ensureBulletinSchema(env);
      if (!(await env.DB.prepare('SELECT id FROM bulletins WHERE id = ?').bind(lkId).first())) return json({ error: 'not_found' }, 404);
    } else {
      return json({ error: 'invalid_request' }, 400);
    }
    var lkHas = await env.DB.prepare('SELECT userId FROM likes WHERE targetType = ? AND targetId = ? AND userId = ?').bind(lkType, lkId, authedUserId).first();
    if (lkHas) await env.DB.prepare('DELETE FROM likes WHERE targetType = ? AND targetId = ? AND userId = ?').bind(lkType, lkId, authedUserId).run();
    else await env.DB.prepare('INSERT OR IGNORE INTO likes (targetType, targetId, userId, createdAt) VALUES (?, ?, ?, ?)').bind(lkType, lkId, authedUserId, new Date().toISOString()).run();
    return json(await likeSummary(env, lkType, lkId, authedUserId));
  }

  if (resource === 'bulletin-files' && request.method === 'POST' && !id) {
    /* 掲示の添付。ワークフロー添付と同じくR2へ置き、/files/bulletin/:id で配る */
    var bfForm;
    try { bfForm = await request.formData(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
    var bfFile = bfForm.get('file');
    if (!bfFile || typeof bfFile.arrayBuffer !== 'function') return json({ error: 'no_file' }, 400);
    if ((bfFile.size || 0) > 50 * 1024 * 1024) return json({ error: 'file_too_large' }, 400);
    var bfId = crypto.randomUUID();
    var bfType = bfFile.type || 'application/octet-stream';
    await env.MYOSOKU_BUCKET.put('bulletin/' + bfId, bfFile.stream(), {
      httpMetadata: { contentType: bfType },
      customMetadata: { fileName: bfFile.name || 'ファイル', uploadedBy: authedUserId }
    });
    return json({ id: bfId, name: bfFile.name || 'ファイル', size: bfFile.size || 0, contentType: bfType });
  }
  if (resource === 'bulletin-files' && request.method === 'DELETE' && id) {
    /* 上げたが掲示に付けなかった添付（「外す」「やめる」）を消す。上げた本人だけ・どの掲示も使っていない物だけ */
    if (!BULLETIN_FILE_ID_RE.test(id)) return json({ error: 'not_found' }, 404);
    var bfdHead = await env.MYOSOKU_BUCKET.head('bulletin/' + id);
    if (!bfdHead) return json({ ok: true });
    if (!bfdHead.customMetadata || bfdHead.customMetadata.uploadedBy !== authedUserId) return json({ error: 'forbidden' }, 403);
    await ensureBulletinSchema(env);
    if (await bulletinFileInUse(env, id)) return json({ ok: true, kept: true });
    await env.MYOSOKU_BUCKET.delete('bulletin/' + id);
    return json({ ok: true });
  }

  if (resource === 'bulletins') {
    /* 掲示板（サイボウズの掲示板の代わり）。全社員が読める・書ける。
     * 直す・消すのは書いた本人と管理者だけ。 */
    await ensureBulletinSchema(env);
    if (request.method === 'GET' && !id) {
      var blRes = await env.DB.prepare('SELECT id, title, category, authorId, authorName, filesJson, createdAt, updatedAt, substr(body, 1, 160) AS excerpt FROM bulletins ORDER BY createdAt DESC').all();
      return json((blRes.results || []).map(parseBulletinRow));
    }
    if (request.method === 'GET' && id) {
      var blRow = await env.DB.prepare('SELECT * FROM bulletins WHERE id = ?').bind(id).first();
      if (!blRow) return json({ error: 'not_found' }, 404);
      var blOut = parseBulletinRow(blRow);
      try { await ensureSocialSchema(env); blOut.likes = await likeSummary(env, 'bulletin', id, authedUserId); } catch (e) { blOut.likes = { count: 0, mine: false, names: [] }; }
      return json(blOut);
    }
    if ((request.method === 'POST' && !id) || (request.method === 'PUT' && id)) {
      var blData;
      try { blData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var blTitle = String((blData && blData.title) || '').trim();
      var blBody = String((blData && blData.body) || '');
      var blCat = String((blData && blData.category) || '');
      if (!blTitle) return json({ error: 'title_required' }, 400);
      if (blTitle.length > 200 || blBody.length > 30000) return json({ error: 'too_long' }, 400);
      if (BULLETIN_CATEGORIES.indexOf(blCat) === -1) return json({ error: 'invalid_category' }, 400);
      var blOld = null;
      if (request.method === 'PUT') {
        blOld = await env.DB.prepare('SELECT authorId, filesJson FROM bulletins WHERE id = ?').bind(id).first();
        if (!blOld) return json({ error: 'not_found' }, 404);
        if (blOld.authorId !== authedUserId && !(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      }
      var blOldIds = blOld ? bulletinFileIds(blOld.filesJson) : [];
      var blChecked = await verifyBulletinFiles(env, blData.files, authedUserId, blOldIds);
      if (blChecked.error) return json({ error: blChecked.error }, 400);
      var blFiles = blChecked.files;
      var blNow = new Date().toISOString();
      if (request.method === 'POST') {
        var blAuthor = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
        var blNewId = crypto.randomUUID();
        await env.DB.prepare('INSERT INTO bulletins (id, title, body, category, authorId, authorName, filesJson, createdAt, updatedAt, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(blNewId, blTitle, blBody, blCat, authedUserId, (blAuthor && blAuthor.name) || '', JSON.stringify(blFiles), blNow, blNow, null).run();
        /* 新しい掲示を、書いた本人以外の全員に知らせる（ポータルの新着お知らせだけ・メールは送らない） */
        try {
          var blAll = await env.DB.prepare('SELECT id FROM users').all();
          var blTo = (blAll.results || []).map(function (r) { return r.id; }).filter(function (u) { return u && u !== authedUserId && u !== 'u1'; });
          await createNotifications(env, blTo, 'bulletin_posted', '掲示板に新しい掲示があります',
            ((blAuthor && blAuthor.name) || '') + 'さん：「' + blTitle + '」（' + blCat + '）', '/');
        } catch (e) { /* お知らせの失敗は掲示に影響させない */ }
        return json({ id: blNewId });
      }
      await env.DB.prepare('UPDATE bulletins SET title = ?, body = ?, category = ?, filesJson = ?, updatedAt = ? WHERE id = ?')
        .bind(blTitle, blBody, blCat, JSON.stringify(blFiles), blNow, id).run();
      var blKept = blFiles.map(function (f) { return f.id; });
      await removeUnusedBulletinFiles(env, blOldIds.filter(function (x) { return blKept.indexOf(x) === -1; }));
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && id) {
      var blDel = await env.DB.prepare('SELECT authorId, filesJson FROM bulletins WHERE id = ?').bind(id).first();
      if (!blDel) return json({ error: 'not_found' }, 404);
      if (blDel.authorId !== authedUserId && !(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      await env.DB.prepare('DELETE FROM bulletins WHERE id = ?').bind(id).run();
      await removeUnusedBulletinFiles(env, bulletinFileIds(blDel.filesJson));
      try { await ensureSocialSchema(env); await env.DB.prepare("DELETE FROM likes WHERE targetType = 'bulletin' AND targetId = ?").bind(id).run(); } catch (e) { /* いいねが残っても見えない */ }
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'wiki-files') {
    /* 社内Wiki：ファイルのアップロード・削除は管理者のみ（ここでroleを確認する）。
     * 一覧の閲覧・ダウンロードは全員可能（ダウンロードは /files/wiki/:id 側）。 */
    if (request.method === 'GET' && !id) {
      var wflUrl = new URL(request.url);
      var wflFolderId = wflUrl.searchParams.get('folderId');
      if (!wflFolderId) return json({ error: 'invalid_request' }, 400);
      var wflResult = await env.DB.prepare('SELECT * FROM wiki_files WHERE folderId = ? ORDER BY createdAt DESC').bind(wflFolderId).all();
      return json(wflResult.results || []);
    }
    if (request.method === 'POST' && !id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      var wflForm;
      try { wflForm = await request.formData(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      var wflFile = wflForm.get('file');
      var wflFolderIdPost = wflForm.get('folderId');
      if (!wflFile || typeof wflFile.arrayBuffer !== 'function') return json({ error: 'no_file' }, 400);
      if (!wflFolderIdPost) return json({ error: 'invalid_request' }, 400);
      var wflFolderRow = await env.DB.prepare('SELECT id FROM wiki_folders WHERE id = ?').bind(wflFolderIdPost).first();
      if (!wflFolderRow) return json({ error: 'folder_not_found' }, 404);
      var wflOwnerRow = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(authedUserId).first();
      var wflNewId = crypto.randomUUID();
      var wflContentType = wflFile.type || 'application/octet-stream';
      await env.MYOSOKU_BUCKET.put('wiki/' + wflNewId, wflFile.stream(), {
        httpMetadata: { contentType: wflContentType }
      });
      var wflNow = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO wiki_files (id, folderId, fileName, size, contentType, uploadedBy, uploadedByName, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(wflNewId, wflFolderIdPost, wflFile.name || 'ファイル', wflFile.size || 0, wflContentType, authedUserId, (wflOwnerRow && wflOwnerRow.name) || '', wflNow).run();
      return json({ id: wflNewId });
    }
    if (request.method === 'DELETE' && id) {
      if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
      await env.MYOSOKU_BUCKET.delete('wiki/' + id);
      await env.DB.prepare('DELETE FROM wiki_files WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  /* 2026-12-17 Googleカレンダーの予定に、ポータルの種類（来客・会議など）を付ける・外す（おでん「押せるように・来客とかも付けられるように・他の人も」）。
   * Googleの予定そのものは書き換えない（招待したお客様に更新メールが飛ばないように）。ポータルの中の印だけ。
   * だれでも付けられる（他の人の予定もだれでも直せる、のポータルの決まりに合わせる）。 */
  if (resource === 'google-event-tags' && request.method === 'POST' && !id) {
    var gtBody = {};
    try { gtBody = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
    var gtOwner = String(gtBody.ownerId || '');
    var gtGid = String(gtBody.googleEventId || '');
    var gtTag = gtBody.tag == null || gtBody.tag === '' ? null : String(gtBody.tag);
    /* 画面の PORTAL_EVENT_TAGS と同じ種類だけ受け付ける */
    var GT_ALLOWED = ['shukkin', 'yasumi', 'juyo', 'kaigi', 'raikyaku', 'gaishutsu', 'moshikomi', 'keiyaku', 'kinsho', 'keiyakukinsho', 'kanrichodaku',
      'kessai', 'mokuketsu', 'shutcho', 'zaitaku', 'kaishoku', 'shiharai', 'shoho', 'saiho1', 'saiho2', 'saiho3', 'shoruikaishu', 'zanmu', 'kaimashi', 'routine', 'task'];
    if (!gtOwner || !gtGid || gtGid.length > 1024 || (gtTag !== null && GT_ALLOWED.indexOf(gtTag) === -1)) return json({ error: 'invalid_request' }, 400);
    var gtUser = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(gtOwner).first();
    if (!gtUser) return json({ error: 'not_found' }, 404);
    await ensureGoogleEventTagSchema(env);
    if (gtTag === null) {
      await env.DB.prepare('DELETE FROM google_event_tags WHERE ownerId = ? AND googleEventId = ?').bind(gtOwner, gtGid).run();
    } else {
      await env.DB.prepare(
        'INSERT INTO google_event_tags (ownerId, googleEventId, tag, updatedBy, updatedAt) VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(ownerId, googleEventId) DO UPDATE SET tag = excluded.tag, updatedBy = excluded.updatedBy, updatedAt = excluded.updatedAt'
      ).bind(gtOwner, gtGid, gtTag, authedUserId, new Date().toISOString()).run();
    }
    return json({ ok: true, tag: gtTag });
  }

  if (resource === 'calendar') {
    await ensurePortalEventIndexes(env);
    if (request.method === 'GET' && !id) {
      var calUrl = new URL(request.url);
      /* viewUserId: 他の同僚（Googleカレンダー連携済みの人のみ）の予定を見る場合に指定。
       * 未指定の場合はログイン本人の予定を表示する。 */
      var viewUserId = calUrl.searchParams.get('viewUserId') || authedUserId;
      var calUser = await env.DB.prepare(
        'SELECT id, name, googleAccessToken, googleRefreshToken, googleTokenExpiry, googleEmail FROM users WHERE id = ?'
      ).bind(viewUserId).first();
      if (!calUser || !calUser.googleRefreshToken) {
        return json({ connected: false, viewingUserId: viewUserId, isSelf: viewUserId === authedUserId });
      }
      var calAccessToken = await getValidGoogleAccessToken(env, calUser);
      if (!calAccessToken) {
        return json({ connected: false, viewingUserId: viewUserId, isSelf: viewUserId === authedUserId, error: 'token_error' });
      }
      var timeMin = calUrl.searchParams.get('timeMin');
      var timeMax = calUrl.searchParams.get('timeMax');
      if (!timeMin || !timeMax) {
        var nowForRange = new Date();
        var firstOfMonth = new Date(nowForRange.getFullYear(), nowForRange.getMonth(), 1);
        var firstOfNextMonth = new Date(nowForRange.getFullYear(), nowForRange.getMonth() + 1, 1);
        timeMin = firstOfMonth.toISOString();
        timeMax = firstOfNextMonth.toISOString();
      }
      /* timeZone を必ず日本時間にする。指定しないとGoogleはその人のカレンダー設定の
       * タイムゾーンで dateTime を返すため、設定が日本以外の人だけ、下の突き合わせと
       * 画面の「文字列の11〜16文字目＝時刻」という読み方がずれ、ポータルの予定の
       * 時刻がずれて上書きされていた。 */
      var calParams = new URLSearchParams({
        timeMin: timeMin, timeMax: timeMax, singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
        timeZone: 'Asia/Tokyo'
      });
      /* 1回の取得では最大250件までしか返らないため、nextPageToken を使って
       * 全ページを取り切る（以前は1ページ目だけを見ており、月内に251件以上の
       * 予定があるとGoogle側に実在する予定まで「無い」と誤判定し、下の
       * 突き合わせ処理でポータル側の予定を誤って削除する原因になっていた）。
       * 全ページの取得が成功した場合のみ primaryFetchComplete を true にし、
       * 削除の判定（突き合わせ）はこれが true のときだけ行う。 */
      var primaryItems = [];
      var primaryFetchComplete = true;
      var primaryPageToken = null;
      var primaryPageCount = 0;
      try {
        do {
          var pageParams = new URLSearchParams(calParams);
          if (primaryPageToken) pageParams.set('pageToken', primaryPageToken);
          var evRes = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + pageParams.toString(), {
            headers: { Authorization: 'Bearer ' + calAccessToken }
          });
          if (!evRes.ok) { primaryFetchComplete = false; break; }
          var evPage = await evRes.json();
          primaryItems = primaryItems.concat(evPage.items || []);
          primaryPageToken = evPage.nextPageToken || null;
          primaryPageCount++;
          /* 1回の表示につき最大2500件（250件×10ページ）まで。通常の利用では
           * まず到達しない上限であり、万一到達した場合は「全件取得できた」とは
           * 言い切れないため、安全側に倒して未完了として扱う（削除は行わない）。 */
          if (primaryPageToken && primaryPageCount >= 10) { primaryFetchComplete = false; break; }
        } while (primaryPageToken);
      } catch (e) {
        return json({ connected: true, email: calUser.googleEmail, events: [], viewingUserId: viewUserId, viewingUserName: calUser.name, isSelf: viewUserId === authedUserId, error: 'fetch_failed' });
      }
      if (!primaryItems.length && !primaryFetchComplete) {
        return json({ connected: true, email: calUser.googleEmail, events: [], viewingUserId: viewUserId, viewingUserName: calUser.name, isSelf: viewUserId === authedUserId, error: 'fetch_failed' });
      }
      var evData = { items: primaryItems };
      /* 同僚の予定を見る時は、Google側で「非公開」にした予定の中身を出さない
       * （いつ予定があるかだけ分かるよう「予定あり」に差し替える。ポータルの非公開の予定と同じ扱い）。 */
      var calViewingOther = viewUserId !== authedUserId;
      var calPrivateGids = [];
      var events = (evData.items || []).map(function (ev) {
        var calHide = calViewingOther && (ev.visibility === 'private' || ev.visibility === 'confidential');
        return {
          id: ev.id,
          title: calHide ? '予定あり' : (ev.summary || '（無題の予定）'),
          isRedacted: calHide,
          location: calHide ? '' : (ev.location || ''),
          start: (ev.start && (ev.start.dateTime || ev.start.date)) || null,
          end: (ev.end && (ev.end.dateTime || ev.end.date)) || null,
          allDay: !!(ev.start && ev.start.date && !ev.start.dateTime)
        };
      });
      /* 同僚の予定を見る時も、Google側で非公開になっているのにポータル側が公開のままの予定を
       * 非公開にそろえる（本人がカレンダーを開くのを待たずに、ポータルの予定一覧から中身が見えないように）。 */
      if (calViewingOther) {
        calPrivateGids = (evData.items || []).filter(function (ev) {
          return ev.id && (ev.visibility === 'private' || ev.visibility === 'confidential');
        }).map(function (ev) { return ev.id; });
        if (calPrivateGids.length) {
          /* 1回に渡せる値の数に上限があるので90件ずつに分け、まとめて1回で書き込む */
          var calPrivStmts = [];
          for (var cpi = 0; cpi < calPrivateGids.length; cpi += 90) {
            var cpChunk = calPrivateGids.slice(cpi, cpi + 90);
            var cpStmt = env.DB.prepare(
              'UPDATE portal_events SET isPrivate = 1 WHERE creatorId = ? AND isPrivate = 0 AND googleEventId IN (' +
              cpChunk.map(function () { return '?'; }).join(', ') + ')'
            );
            calPrivStmts.push(cpStmt.bind.apply(cpStmt, [viewUserId].concat(cpChunk)));
          }
          /* 失敗したら1回だけやり直す。それでも失敗した時は、下の返事に非公開の一覧を付けて、
           * 画面側でもポータルの予定を「予定あり」に伏せる（書き込みの失敗で中身が見えないように）。 */
          rememberPrivateGids(viewUserId, calPrivateGids);
          try { await env.DB.batch(calPrivStmts); }
          catch (e) {
            try { await env.DB.batch(calPrivStmts); }
            catch (e2) { /* サーバーの控えと画面側で伏せる。次にカレンダーを開いた時にもう一度そろえる */ }
          }
        }
      }
      /* 「primary」カレンダー以外（本人がGoogle側で追加した別のカレンダー、
       * 共有カレンダー等）に登録した予定は、今までここで取得していなかったため
       * ポータル側に反映されなかった。ポータル作成分の突き合わせ（上の
       * reconcile処理）はprimaryだけで十分だが、表示用の取得はその人の
       * カレンダー一覧すべてを対象にする（取得できなかったものは無視して
       * 続行し、件数が多すぎる場合は先頭10件までに留める）。
       *
       * ただし、これは自分自身の表示（viewUserId省略、または本人）の時だけ行う。
       * 同僚の予定を「常時表示」等で閲覧する場合（viewUserId !== authedUserId）は
       * primaryカレンダー（会社の勤務予定として連携している分）だけに留め、
       * その人がGoogleアカウントに追加している他の個人的なカレンダー（私用の
       * 予定等）まで同僚に見えてしまわないようにする。 */
      if (viewUserId === authedUserId) try {
        var calListRes = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=50', {
          headers: { Authorization: 'Bearer ' + calAccessToken }
        });
        if (calListRes.ok) {
          var calListData = await calListRes.json();
          var otherCalendars = (calListData.items || [])
            .filter(function (c) { return !c.primary && c.id && c.selected !== false; })
            .slice(0, 10);
          /* 以前は1件ずつ順番にawaitしており、カレンダーが多いと表示が遅かった
           * （コードレビュー「速さ」指摘：最大13回のGoogle API呼び出しが順番）。
           * 各カレンダーの取得は互いに独立しているためPromise.allで並列化する
           * （1件の失敗は他に影響させず、そのカレンダー分だけ空扱いにする）。 */
          var otherCalResults = await Promise.all(otherCalendars.map(function (oc) {
            return fetch(
              'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(oc.id) + '/events?' + calParams.toString(),
              { headers: { Authorization: 'Bearer ' + calAccessToken } }
            ).then(function (res) { return res.ok ? res.json() : null; }).catch(function () { return null; });
          }));
          otherCalResults.forEach(function (otherEvData) {
            if (!otherEvData) return;
            (otherEvData.items || []).forEach(function (ev) {
              events.push({
                id: ev.id,
                title: ev.summary || '（無題の予定）',
                start: (ev.start && (ev.start.dateTime || ev.start.date)) || null,
                end: (ev.end && (ev.end.dateTime || ev.end.date)) || null,
                allDay: !!(ev.start && ev.start.date && !ev.start.dateTime),
                location: ev.location || ''
              });
            });
          });
        }
      } catch (e) { /* カレンダー一覧の取得に失敗してもprimary分の表示は継続する */ }
      /* Googleカレンダー側で直接削除・変更された予定を検知し、ポータル側にも
       * 反映する（突き合わせ方式）。このカレンダーの持ち主（viewUserId）が
       * ポータルで作成し、かつGoogleカレンダーに反映済み（googleEventId）の
       * 予定について、表示中の期間でGoogle側の一覧に見当たらないものは
       * Google側で削除されたと判断してポータル側からも削除し、見つかった
       * ものは件名・日時・終日・場所・メモをGoogle側の内容で上書きする
       * （参加者欄はポータル側の管理のままとし、Google側の出席者からは
       * 反映しない）。この月を誰かが開いたタイミングでのみ反映されるため、
       * 即時ではない点に注意（Webhook等は未実装）。
       *
       * 削除の判定対象（reconcileFrom〜reconcileTo）は、実際にGoogleへ問い合わせた
       * 期間（timeMin〜timeMax）と必ず一致させる。以前はこれより前後1日ずつ
       * 広く取っていたため、その余白の1日にある正常な予定まで「Google側に
       * 見当たらない＝削除された」と誤判定し、ポータル側の予定が消えてしまう
       * 不具合があった。timeMaxはGoogle API上は排他的（その瞬間ちょうどは含まない）
       * ため、reconcileToも同様に排他的（eventDate < reconcileTo）として扱う。
       * また、全ページの取得が完了できなかった場合（primaryFetchComplete が false）は
       * 「見当たらない＝削除された」と判定する材料が不完全なため、削除は一切行わず
       * 上書き更新のみ行う（取得できたページの中で見つかった予定は、更新しても安全）。
       *
       * さらに、この突き合わせ（ポータル側データの上書き・削除）は本人がこの
       * カレンダーを開いた時だけ行う。以前は同僚が「常時表示」等でこの人の
       * 予定を閲覧しただけで、閲覧者には何の表示も変化がないまま本人の
       * ポータル予定が書き換わる／削除されることがあった（閲覧という読み取り
       * 操作のはずが、見られる側のデータに副作用を起こしていた）。 */
      if (viewUserId === authedUserId) try {
        var googleEventById = {};
        (evData.items || []).forEach(function (gev) { googleEventById[gev.id] = gev; });
        /* 突き合わせの日付範囲は日本時間で切る。以前は世界時（UTC）の日付で切っており、
         * 日本時間の0時始まりの範囲が前日から始まる扱いになって、Googleの取得範囲に
         * 入らない前日の予定を「Googleで消された」と見なして削除していた。
         * 開始が日本時間の0時ちょうどでない時は翌日から（範囲外を消さない側に倒す）。 */
        var JST_OFFSET_MS = 9 * 60 * 60 * 1000;
        var reconcileFromJst = new Date(Date.parse(timeMin) + JST_OFFSET_MS).toISOString();
        var reconcileFrom = reconcileFromJst.slice(0, 10);
        if (reconcileFromJst.slice(11, 23) !== '00:00:00.000') {
          reconcileFrom = new Date(Date.parse(reconcileFrom + 'T00:00:00Z') + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        }
        var reconcileTo = new Date(Date.parse(timeMax) + JST_OFFSET_MS).toISOString().slice(0, 10);
        var syncedRowsResult = await env.DB.prepare(
          'SELECT id, title, eventDate, startTime, endTime, allDay, location, memo, googleEventId, isPrivate FROM portal_events WHERE creatorId = ? AND googleEventId IS NOT NULL AND eventDate >= ? AND eventDate < ?'
        ).bind(viewUserId, reconcileFrom, reconcileTo).all();
        var syncedRows = (syncedRowsResult && syncedRowsResult.results) || [];
        /* 以前は1行ごとにUPDATE/DELETEをawaitしており、同期対象が多いと遅かった
         * （コードレビュー「速さ」指摘）。まとめてenv.DB.batch()で1回のリクエストに
         * する（D1のbatchはトランザクションとして実行される）。 */
        var reconcileStmts = [];
        var reconcileGoneIds = [];
        for (var reconcileI = 0; reconcileI < syncedRows.length; reconcileI++) {
          var reconcileRow = syncedRows[reconcileI];
          var gev = googleEventById[reconcileRow.googleEventId];
          if (!gev) {
            if (primaryFetchComplete) {
              reconcileStmts.push(env.DB.prepare('DELETE FROM portal_events WHERE id = ?').bind(reconcileRow.id)); reconcileGoneIds.push(reconcileRow.id);
            }
            continue;
          }
          var gAllDay = !!(gev.start && gev.start.date && !gev.start.dateTime);
          var gEventDate = null, gStartTime = null, gEndTime = null;
          if (gAllDay) {
            gEventDate = gev.start.date;
          } else {
            var gStartRaw = gev.start && gev.start.dateTime;
            var gEndRaw = gev.end && gev.end.dateTime;
            if (gStartRaw) { gEventDate = gStartRaw.slice(0, 10); gStartTime = gStartRaw.slice(11, 16); }
            if (gEndRaw) { gEndTime = gEndRaw.slice(11, 16); }
          }
          /* Google側で「非公開」にされた予定は、ポータル側も非公開にそろえる（同僚に中身を見せない）。
           * 逆（非公開→公開）はしない（安全な側に倒す）。 */
          if ((gev.visibility === 'private' || gev.visibility === 'confidential') && !reconcileRow.isPrivate) {
            reconcileStmts.push(env.DB.prepare('UPDATE portal_events SET isPrivate = 1 WHERE id = ?').bind(reconcileRow.id));
          }
          if (!gEventDate) continue; // 日時が取得できない場合は上書きしない
          var gTitle = gev.summary || '（無題の予定）';
          var gLocation = gev.location || '';
          var gMemo = gev.description || '';
          var changed = reconcileRow.title !== gTitle || reconcileRow.eventDate !== gEventDate ||
            reconcileRow.startTime !== gStartTime || reconcileRow.endTime !== gEndTime ||
            !!reconcileRow.allDay !== gAllDay || (reconcileRow.location || '') !== gLocation ||
            (reconcileRow.memo || '') !== gMemo;
          if (changed) {
            reconcileStmts.push(env.DB.prepare(
              'UPDATE portal_events SET title = ?, eventDate = ?, startTime = ?, endTime = ?, allDay = ?, location = ?, memo = ?, updatedAt = ? WHERE id = ?'
            ).bind(gTitle, gEventDate, gStartTime, gEndTime, gAllDay ? 1 : 0, gLocation, gMemo, new Date().toISOString(), reconcileRow.id));
          }
        }
        if (reconcileStmts.length) await env.DB.batch(reconcileStmts);
        if (reconcileGoneIds.length) await cleanupEventSocial(env, reconcileGoneIds);
      } catch (e) { /* 突き合わせに失敗しても予定取得自体は継続する */ }
      /* 2026-12-17 Googleの予定にポータルで付けた種類（来客・会議など）を添える。Googleの予定そのものは触らない */
      try {
        await ensureGoogleEventTagSchema(env);
        var gtRows = (await env.DB.prepare('SELECT googleEventId, tag FROM google_event_tags WHERE ownerId = ?').bind(viewUserId).all()).results || [];
        if (gtRows.length) {
          var gtMap = {};
          gtRows.forEach(function (r) { gtMap[r.googleEventId] = r.tag; });
          events.forEach(function (ev) { if (ev && !ev.isRedacted && gtMap[ev.id]) ev.tag = gtMap[ev.id]; });
        }
      } catch (e) { /* 種類が読めなくても予定は出す */ }
      return json({ connected: true, email: calUser.googleEmail, events: events, viewingUserId: viewUserId, viewingUserName: calUser.name, isSelf: viewUserId === authedUserId, privateGoogleEventIds: calPrivateGids });
    }
    if (request.method === 'DELETE' && !id) {
      await env.DB.prepare(
        'UPDATE users SET googleAccessToken = NULL, googleRefreshToken = NULL, googleTokenExpiry = NULL, googleEmail = NULL, googleConnectedAt = NULL WHERE id = ?'
      ).bind(authedUserId).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'facilities') {
    /* 施設（会議室など）の一覧。見るのはログインしている全員、
     * 追加・名前の変更・並べ替え・削除は管理者だけ。 */
    await ensureFacilitySchema(env);
    await ensurePortalEventIndexes(env);
    if (request.method === 'GET' && !id) {
      return json(await listFacilities(env));
    }
    if (!(await isAdminUser(env, authedUserId))) return json({ error: 'forbidden' }, 403);
    var facBody = null;
    if (request.method === 'POST' || request.method === 'PUT') {
      try { facBody = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!facBody || typeof facBody !== 'object') return json({ error: 'invalid_request' }, 400);
    }
    if (request.method === 'POST' && !id) {
      var facName = String(facBody.name || '').trim().slice(0, 40);
      if (!facName) return json({ error: 'invalid_request' }, 400);
      var facMax = await env.DB.prepare('SELECT MAX(sortOrder) AS m FROM facilities').first();
      var facNew = { id: crypto.randomUUID(), name: facName, sortOrder: ((facMax && facMax.m) || 0) + 1, createdAt: new Date().toISOString() };
      await env.DB.prepare('INSERT INTO facilities (id, name, sortOrder, createdAt) VALUES (?, ?, ?, ?)')
        .bind(facNew.id, facNew.name, facNew.sortOrder, facNew.createdAt).run();
      return json(facNew);
    }
    if (request.method === 'PUT' && id === 'order') {
      /* 並べ替え：{ ids: [...] } の順に sortOrder を振り直す */
      var facOrder = Array.isArray(facBody.ids) ? facBody.ids.filter(function (x) { return typeof x === 'string'; }) : null;
      if (!facOrder) return json({ error: 'invalid_request' }, 400);
      if (facOrder.length) {
        await env.DB.batch(facOrder.map(function (fid, i) {
          return env.DB.prepare('UPDATE facilities SET sortOrder = ? WHERE id = ?').bind(i + 1, fid);
        }));
      }
      return json(await listFacilities(env));
    }
    if (request.method === 'PUT' && id) {
      var facExisting = await env.DB.prepare('SELECT id FROM facilities WHERE id = ?').bind(id).first();
      if (!facExisting) return json({ error: 'not_found' }, 404);
      var facNewName = String(facBody.name || '').trim().slice(0, 40);
      if (!facNewName) return json({ error: 'invalid_request' }, 400);
      await env.DB.prepare('UPDATE facilities SET name = ? WHERE id = ?').bind(facNewName, id).run();
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && id) {
      /* 予定に残る施設IDは、施設一覧に無い物として表示・重なりの確かめから外れる */
      await env.DB.prepare('DELETE FROM facilities WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'portal-events') {
    /* ---- ポータル内の予定（複数人参加OK） ----
     * 表示できるのは、自分が作成者の予定／自分が参加者に指定された予定／
     * 「表示する人を選択」（calendarWatchIds）でその作成者をオンにしている場合
     * のみ（Googleカレンダーの「表示する人」と同じ基準で揃える）。
     * ただし作成者・参加者以外（＝「表示する人を選択」で見えているだけの人）に対し、
     * isPrivate（非公開）な予定は「いつ・何時から予定があるか」だけを見せ、
     * 件名・場所・メモ等の内容は見せない（件名は「予定あり」に差し替える）。
     * 編集・削除は作成者本人のみ、参加者欄はGoogleカレンダー招待の宛先選択用。
     * 作成者が書き込み権限付きでGoogleカレンダーと連携済みの場合、作成者本人の
     * 実際のGoogleカレンダーにも反映し、参加者にはGoogle側からカレンダー
     * 招待メールが送られる（googleEventId列で紐づくGoogle側イベントを追跡）。 */
    await ensureFacilitySchema(env);
    await ensurePortalEventIndexes(env);
    if (request.method === 'GET' && !id) {
      var peUrl = new URL(request.url);
      var peFrom = peUrl.searchParams.get('from'); // YYYY-MM-DD
      var peTo = peUrl.searchParams.get('to');
      var peViewerRow = await env.DB.prepare('SELECT calendarWatchIds FROM users WHERE id = ?').bind(authedUserId).first();
      var peWatchIds = [];
      try {
        var peParsedWatch = JSON.parse((peViewerRow && peViewerRow.calendarWatchIds) || '[]');
        if (Array.isArray(peParsedWatch)) peWatchIds = peParsedWatch;
      } catch (e) { peWatchIds = []; }
      /* グループ週表示・空き時間・施設の表示用の任意の引数。
       * members=id,id,...（最大100人）：その人が作成者か参加者の予定も返す。
       * facilities=1：施設を使う予定も返す。
       * どちらも非公開の差し替えは下の同じ基準を通す。引数が無ければ今までと同じ。 */
      var peMembers = (peUrl.searchParams.get('members') || '').split(',').map(function (s) { return s.trim(); })
        .filter(Boolean).slice(0, 100);
      var peWithFacilities = peUrl.searchParams.get('facilities') === '1';
      /* 2026-12-17 読む量を減らす：期間（from/to）があれば、その期間の行だけを読む（eventDate の索引を使う）。
       * 以前は毎回表を丸ごと読み、Cloudflare D1 の無料枠（1日の読み込み行数）を使い切ってポータルが止まった。 */
      var peDateRe = /^\d{4}-\d{2}-\d{2}$/;
      var peWhere = [];
      var peBinds = [];
      if (peFrom && peDateRe.test(peFrom)) { peWhere.push('eventDate >= ?'); peBinds.push(peFrom); }
      if (peTo && peDateRe.test(peTo)) { peWhere.push('eventDate <= ?'); peBinds.push(peTo); }
      var peListStmt = env.DB.prepare('SELECT * FROM portal_events' + (peWhere.length ? ' WHERE ' + peWhere.join(' AND ') : '') + ' ORDER BY eventDate, startTime');
      var peListResult = await (peBinds.length ? peListStmt.bind.apply(peListStmt, peBinds) : peListStmt).all();
      var peRows = (peListResult.results || []).map(parsePortalEventRow).map(function (ev) {
        var isOwnerOrInvited = ev.creatorId === authedUserId || ev.participants.some(function (p) { return p.id === authedUserId; });
        if (isOwnerOrInvited) { ev.isRedacted = false; return ev; }
        var peByMember = peMembers.length > 0 && (peMembers.indexOf(ev.creatorId) !== -1 ||
          ev.participants.some(function (p) { return peMembers.indexOf(p.id) !== -1; }));
        var peByFacility = peWithFacilities && ev.facilityIds.length > 0;
        if (peWatchIds.indexOf(ev.creatorId) === -1 && !peByMember && !peByFacility) return null; // 表示対象外
        if (!ev.isPrivate && !isRememberedPrivateGid(ev.creatorId, ev.googleEventId)) { ev.isRedacted = false; return ev; }
        /* 非公開：いつ予定があるかだけ分かるように、内容は「予定あり」に差し替える */
        return {
          id: ev.id, eventDate: ev.eventDate, startTime: ev.startTime, endTime: ev.endTime, allDay: ev.allDay,
          title: '予定あり', location: '', memo: '', tag: null,
          creatorId: ev.creatorId, creatorName: ev.creatorName,
          participants: [], isPrivate: true, isRedacted: true,
          /* 「誰の予定か」でグループ表示の行に置くための番号だけ（名前・件名は出さない）。
           * 引数を使う時だけ付けるので、今までの一覧の中身は変わらない。 */
          participantIds: (peMembers.length ? ev.participants.map(function (p) { return p.id; }) : undefined),
          /* 施設がふさがっている事は伝える（件名は出さない） */
          facilityIds: ev.facilityIds,
          /* Googleの予定の番号は中身を含まない。残しておかないと、画面でGoogle側から来た同じ予定と
           * 重ねられず「予定あり」が2つ並ぶ。 */
          googleEventId: ev.googleEventId || null, googleSynced: !!ev.googleSynced,
          createdAt: ev.createdAt, updatedAt: ev.updatedAt
        };
      }).filter(Boolean);
      if (peFrom) peRows = peRows.filter(function (ev) { return ev.eventDate >= peFrom; });
      if (peTo) peRows = peRows.filter(function (ev) { return ev.eventDate <= peTo; });
      return json(peRows);
    }
    if (request.method === 'POST' && !id) {
      var peCreateData;
      try { peCreateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!peCreateData || !peCreateData.title || !peCreateData.eventDate) {
        return json({ error: 'invalid_request' }, 400);
      }
      var peExpanded = expandPortalEventDates(peCreateData);
      if (peExpanded.error) {
        return json({ error: peExpanded.error, maxCount: PORTAL_EVENT_SERIES_MAX_COUNT }, 400);
      }
      var peDates = peExpanded.dates;
      /* 施設：実在する物だけ残し、繰り返しで作る全日付について重なりを確かめる */
      var peFacilityIds = await cleanFacilityIds(env, peCreateData.facilityIds);
      if (peFacilityIds.length) {
        var peConflicts = await findFacilityConflicts(env, {
          facilityIds: peFacilityIds, dates: peDates, allDay: !!peCreateData.allDay,
          startTime: peCreateData.startTime, endTime: peCreateData.endTime, excludeIds: [], viewerId: authedUserId
        });
        if (peConflicts.length) return json({ error: 'facility_conflict', conflicts: peConflicts }, 409);
      }
      var peFacilityIdsJson = JSON.stringify(peFacilityIds);
      var peSeriesId = peDates.length > 1 ? crypto.randomUUID() : null;
      var peNow = new Date().toISOString();

      /* 参加者・氏名はどの日程でも共通なので、日程の件数ぶん繰り返さず1回だけ調べる
       * （件数が多いシリーズ登録でサブリクエスト数が膨らまないようにするため）。 */
      var peParticipantIds = Array.isArray(peCreateData.participantIds) ? peCreateData.participantIds.filter(Boolean) : [];
      if (peParticipantIds.indexOf(authedUserId) === -1) peParticipantIds.push(authedUserId);
      var peUniqueIds = peParticipantIds.filter(function (v, i, arr) { return arr.indexOf(v) === i; });
      var peNamesById = await lookupUserNames(env, peUniqueIds);
      var peParticipants = peUniqueIds.map(function (pid) { return { id: pid, name: peNamesById[pid] || '' }; });
      var peParticipantsJson = JSON.stringify(peParticipants);

      var peCols = ['id', 'title', 'eventDate', 'startTime', 'endTime', 'allDay', 'location', 'memo', 'isPrivate', 'tag', 'seriesId',
        'creatorId', 'creatorName', 'participantsJson', 'createdAt', 'updatedAt', 'facilityIdsJson'];
      var peInsertSql = 'INSERT INTO portal_events (' + peCols.join(', ') + ') VALUES (' + peCols.map(function () { return '?'; }).join(', ') + ')';
      var peRows = peDates.map(function (eventDate) {
        return {
          id: crypto.randomUUID(),
          title: peCreateData.title || '',
          eventDate: eventDate,
          startTime: peCreateData.allDay ? null : (peCreateData.startTime || null),
          endTime: peCreateData.allDay ? null : (peCreateData.endTime || null),
          allDay: !!peCreateData.allDay,
          location: peCreateData.location || '',
          memo: peCreateData.memo || '',
          isPrivate: !!peCreateData.isPrivate,
          tag: peCreateData.tag || null
        };
      });

      /* 日程ぶんのINSERTは1件ずつではなく、1回のバッチにまとめて送る
       * （件数が多いシリーズ登録でサブリクエスト数が膨らまないようにするため）。 */
      /* 施設を使う時は「重なる予定が無い時だけ入れる」1文にする（同時に2人が予約しても片方だけ通す） */
      var peGuardSql = peFacilityIds.length
        ? 'INSERT INTO portal_events (' + peCols.join(', ') + ') SELECT ' + peCols.map(function () { return '?'; }).join(', ') +
          ' WHERE NOT ' + facilityConflictExistsSql()
        : peInsertSql;
      var peInsertStmts = peRows.map(function (row) {
        var binds = [
          row.id, row.title, row.eventDate, row.startTime, row.endTime, row.allDay ? 1 : 0,
          row.location, row.memo, row.isPrivate ? 1 : 0, row.tag, peSeriesId,
          authedUserId, peNamesById[authedUserId] || '', peParticipantsJson, peNow, peNow, peFacilityIdsJson
        ];
        if (peFacilityIds.length) binds = binds.concat(facilityConflictBinds(row.eventDate, row.id, peFacilityIds, row.allDay, row.startTime, row.endTime));
        var st = env.DB.prepare(peGuardSql);
        return st.bind.apply(st, binds);
      });
      var peBatchRes = await env.DB.batch(peInsertStmts);
      if (peFacilityIds.length && (peBatchRes || []).some(function (r) { return r && r.meta && r.meta.changes === 0; })) {
        /* 確かめた直後に別の人が同じ施設を取った：入った分も取り消して、1件も保存しない */
        var peUndo = peRows.map(function (row) { return env.DB.prepare('DELETE FROM portal_events WHERE id = ?').bind(row.id); });
        await env.DB.batch(peUndo);
        var peRaceConflicts2 = await findFacilityConflicts(env, {
          facilityIds: peFacilityIds, dates: peDates, allDay: !!peCreateData.allDay,
          startTime: peCreateData.startTime, endTime: peCreateData.endTime, excludeIds: [], viewerId: authedUserId
        });
        return json({ error: 'facility_conflict', conflicts: peRaceConflicts2 }, 409);
      }

      var peCreatedIds = peRows.map(function (row) { return row.id; });
      var peAnyUnsynced = false;

      /* 非公開の予定は、本人の実際のGoogleカレンダーには反映しない。
       * 反映すると「表示する人を選択」で本人のGoogleカレンダーを見ている人に
       * 件名等の内容がそのまま見えてしまい、非公開の意味が無くなるため。
       * 参加者（自分以外）のメールアドレスもどの日程でも共通なので、1回だけ調べる。 */
      var peSyncRows = peRows.filter(function (row) { return !row.isPrivate; });
      if (peSyncRows.length) {
        var peEmails = await lookupUserEmails(env, peParticipants.map(function (p) { return p.id; }).filter(function (pid) { return pid !== authedUserId; }));
        var peGoogleUpdateStmts = [];
        for (var peSI = 0; peSI < peSyncRows.length; peSI++) {
          var peSyncRow = peSyncRows[peSI];
          var peSyncResult = await syncPortalEventToGoogle(env, 'create', {
            creatorId: authedUserId, title: peSyncRow.title, eventDate: peSyncRow.eventDate,
            startTime: peSyncRow.startTime, endTime: peSyncRow.endTime, allDay: peSyncRow.allDay,
            location: peSyncRow.location, memo: peSyncRow.memo
          }, peEmails);
          if (peSyncResult.googleEventId) {
            peGoogleUpdateStmts.push(env.DB.prepare('UPDATE portal_events SET googleEventId = ? WHERE id = ?').bind(peSyncResult.googleEventId, peSyncRow.id));
          }
          if (!peSyncResult.synced) peAnyUnsynced = true;
        }
        /* googleEventIdの反映も、1件ずつではなく1回のバッチにまとめて送る。 */
        if (peGoogleUpdateStmts.length) {
          await env.DB.batch(peGoogleUpdateStmts);
        }
      }

      /* 2026-12-17 予定が追加された参加者（自分以外）へ、タスク依頼・ワークフロー
       * 承認依頼などと同じ方法（プッシュ通知＋お知らせ記録、お知らせ記録からは
       * NOTIFICATION_TYPES_MAILED_HERE経由で自動的にメールも送られる）で知らせる。
       * 非公開の予定でも、参加者として選ばれている本人には知らせる
       * （非公開はGoogleカレンダー同期や他の同僚への表示だけを制限するものなので）。 */
      var peNotifyIds = peUniqueIds.filter(function (pid) { return pid !== authedUserId; });
      if (peNotifyIds.length) {
        var peNotifyDateLabel = peRows.length > 1 ? (peRows[0].eventDate + '　ほか全' + peRows.length + '件') : peRows[0].eventDate;
        try {
          await sendPushToUsers(env, peNotifyIds, {
            title: '予定が追加されました',
            body: (peNamesById[authedUserId] || '担当者') + 'さんから予定「' + (peCreateData.title || '') + '」（' + peNotifyDateLabel + '）が追加されました。',
            url: '/'
          });
        } catch (e) { /* プッシュ通知の失敗は予定作成に影響させない */ }
        try {
          await createNotifications(
            env, peNotifyIds, 'event_added',
            '予定に追加されました',
            (peNamesById[authedUserId] || '担当者') + 'さんの予定「' + (peCreateData.title || '') + '」（' + peNotifyDateLabel + '）',
            '/'
          );
        } catch (e) { /* お知らせ記録の失敗は予定作成に影響させない */ }
      }
      return json({
        id: peCreatedIds[0], ids: peCreatedIds, count: peCreatedIds.length, seriesId: peSeriesId,
        googleSynced: !peAnyUnsynced
      });
    }
    if (request.method === 'PUT' && id) {
      var peExisting = await env.DB.prepare('SELECT creatorId, isPrivate, googleEventId, facilityIdsJson, participantsJson FROM portal_events WHERE id = ?').bind(id).first();
      if (!peExisting) return json({ error: 'not_found' }, 404);
      /* 2026-12-11 アプリ全体の仕様：他の人の予定も変更できる（先方の要望。サイボウズと同じ）。
       * ただし中身が伏せられる非公開の予定（作成者・参加者以外から見て）は変えられない。削除は作成者だけのまま。 */
      var peEditorInvolved = peExisting.creatorId === authedUserId || parsePortalEventRow({ participantsJson: peExisting.participantsJson }).participants.some(function (p) { return p.id === authedUserId; });
      var peHiddenToEditor = !peEditorInvolved && (peExisting.isPrivate || isRememberedPrivateGid(peExisting.creatorId, peExisting.googleEventId));
      if (peHiddenToEditor) return json({ error: 'forbidden' }, 403);
      var peCreatorId = peExisting.creatorId;
      var peUpdateData;
      try { peUpdateData = await request.json(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
      if (!peUpdateData || !peUpdateData.title || !peUpdateData.eventDate) {
        return json({ error: 'invalid_request' }, 400);
      }
      /* 施設：送られてきた時は確かめて置き換え、送られてこない時（古い画面）は今のまま。
       * どちらでも、日時を変えた後に他の予定と重ならないかを確かめる（自分自身は除く）。 */
      var peUpdFacilityIds;
      /* 2026-12-11 裏用の項目を外から送られても使わない（重複チェックのすり抜け防止） */
      delete peUpdateData.cleanFacilityIds;
      delete peUpdateData.facilityGuardIds;
      if (Array.isArray(peUpdateData.facilityIds)) {
        peUpdFacilityIds = await cleanFacilityIds(env, peUpdateData.facilityIds);
        peUpdateData.cleanFacilityIds = peUpdFacilityIds;
      } else {
        peUpdFacilityIds = parsePortalEventRow({ facilityIdsJson: peExisting.facilityIdsJson }).facilityIds;
      }
      if (peUpdFacilityIds.length) {
        var peUpdConflicts = await findFacilityConflicts(env, {
          facilityIds: peUpdFacilityIds, dates: [peUpdateData.eventDate], allDay: !!peUpdateData.allDay,
          startTime: peUpdateData.startTime, endTime: peUpdateData.endTime, excludeIds: [id], viewerId: authedUserId
        });
        if (peUpdConflicts.length) return json({ error: 'facility_conflict', conflicts: peUpdConflicts }, 409);
        peUpdateData.facilityGuardIds = peUpdFacilityIds;
      }
      /* 2026-12-17 「作成者は参加者から外さない」保護は、作成者本人がその予定を
       * 編集している時だけ働かせる。他の人の予定も編集できる仕様（2026-12-11）に
       * なって以降、これが常に働いてしまうと、他の人が開いた予定で作成者の
       * チェックを外して保存しても、作成者が強制的に参加者へ戻されてしまう
       * バグになっていた（例：辻口が作成した予定を他の人が編集し、辻口の
       * チェックを外しても外れない）。作成者自身が編集する場合は、これまで通り
       * 自分を誤って参加者から外せないようにする。 */
      var peUpdWritten = await updatePortalEvent(env, id, peUpdateData, (authedUserId === peCreatorId) ? peCreatorId : null);
      if (peUpdWritten === null) {
        /* 確かめた直後に別の人が同じ施設を取った */
        var peRaceConflicts = await findFacilityConflicts(env, {
          facilityIds: peUpdFacilityIds, dates: [peUpdateData.eventDate], allDay: !!peUpdateData.allDay,
          startTime: peUpdateData.startTime, endTime: peUpdateData.endTime, excludeIds: [id], viewerId: authedUserId
        });
        return json({ error: 'facility_conflict', conflicts: peRaceConflicts }, 409);
      }
      var updatedRow = parsePortalEventRow(await env.DB.prepare('SELECT * FROM portal_events WHERE id = ?').bind(id).first());
      /* 2026-12-17 編集によって新しく参加者に加わった人（自分以外）だけへ、
       * タスクの担当者追加と同じ考え方で知らせる（既存の参加者へ編集のたびに
       * 再通知しないよう、更新前の参加者リストと比較する）。 */
      var peOldParticipantIds = parsePortalEventRow({ participantsJson: peExisting.participantsJson }).participants.map(function (p) { return p.id; });
      var peNewlyAddedIds = updatedRow.participants.map(function (p) { return p.id; }).filter(function (pid) {
        return pid !== authedUserId && peOldParticipantIds.indexOf(pid) === -1;
      });
      if (peNewlyAddedIds.length) {
        var peEditorNamesById = await lookupUserNames(env, [authedUserId]);
        try {
          await sendPushToUsers(env, peNewlyAddedIds, {
            title: '予定が追加されました',
            body: (peEditorNamesById[authedUserId] || '担当者') + 'さんから予定「' + (updatedRow.title || '') + '」（' + (updatedRow.eventDate || '') + '）に追加されました。',
            url: '/'
          });
        } catch (e) { /* プッシュ通知の失敗は更新処理に影響させない */ }
        try {
          await createNotifications(
            env, peNewlyAddedIds, 'event_added',
            '予定に追加されました',
            (peEditorNamesById[authedUserId] || '担当者') + 'さんの予定「' + (updatedRow.title || '') + '」（' + (updatedRow.eventDate || '') + '）',
            '/'
          );
        } catch (e) { /* お知らせ記録の失敗は更新処理に影響させない */ }
      }
      /* 公開に戻した予定は、同僚の表示で伏せるための控えからも外す */
      if (!updatedRow.isPrivate) forgetPrivateGid(peCreatorId, updatedRow.googleEventId);
      /* もとから非公開で、Googleの予定とつながっている予定（＝本人がGoogle側で非公開にした予定）：
       * Googleから消さず、Google側も非公開のまま内容だけ直す。 */
      if (updatedRow.isPrivate && updatedRow.googleEventId && peExisting.isPrivate && peExisting.googleEventId) {
        var privEmails = await lookupUserEmails(env, updatedRow.participants.map(function (p) { return p.id; }).filter(function (pid) { return pid !== peCreatorId; }));
        var privSync = await syncPortalEventToGoogle(env, 'update', updatedRow, privEmails);
        if (privSync.googleEventId && privSync.googleEventId !== updatedRow.googleEventId) {
          await env.DB.prepare('UPDATE portal_events SET googleEventId = ? WHERE id = ?').bind(privSync.googleEventId, id).run();
        }
        return json({ id: id, googleSynced: privSync.synced });
      }
      /* ポータルで非公開に変更された場合：すでにGoogle側へ反映済みなら削除して追従させ、
       * 以後はGoogleカレンダーには反映しない（内容が漏れないようにするため）。 */
      if (updatedRow.isPrivate) {
        if (updatedRow.googleEventId) {
          await syncPortalEventToGoogle(env, 'delete', updatedRow, []);
          await env.DB.prepare('UPDATE portal_events SET googleEventId = NULL WHERE id = ?').bind(id).run();
        }
        return json({ id: id, googleSynced: false });
      }
      var updateEmails = await lookupUserEmails(env, updatedRow.participants.map(function (p) { return p.id; }).filter(function (pid) { return pid !== peCreatorId; }));
      var updateSync = await syncPortalEventToGoogle(env, 'update', updatedRow, updateEmails);
      if (updateSync.googleEventId !== updatedRow.googleEventId) {
        await env.DB.prepare('UPDATE portal_events SET googleEventId = ? WHERE id = ?').bind(updateSync.googleEventId, id).run();
      }
      return json({ id: id, googleSynced: updateSync.synced });
    }
    if (request.method === 'DELETE' && id) {
      var peDelRow = await env.DB.prepare('SELECT * FROM portal_events WHERE id = ?').bind(id).first();
      if (!peDelRow) return json({ error: 'not_found' }, 404);
      if (peDelRow.creatorId !== authedUserId) return json({ error: 'forbidden' }, 403);
      var peDelUrl = new URL(request.url);
      var peDeleteScope = peDelUrl.searchParams.get('scope');
      if (peDeleteScope === 'series' && peDelRow.seriesId) {
        /* 「このシリーズをすべて削除」：同じseriesIdを持つ、自分が作成者の予定を
         * まとめて削除する（他人の予定が混ざることはないはずだが、creatorIdも
         * 念のため条件に含める）。 */
        var peSeriesRows = await env.DB.prepare(
          'SELECT * FROM portal_events WHERE seriesId = ? AND creatorId = ?'
        ).bind(peDelRow.seriesId, authedUserId).all();
        var peSeriesList = peSeriesRows.results || [];
        for (var peSI = 0; peSI < peSeriesList.length; peSI++) {
          await syncPortalEventToGoogle(env, 'delete', peSeriesList[peSI], []);
        }
        await env.DB.prepare('DELETE FROM portal_events WHERE seriesId = ? AND creatorId = ?')
          .bind(peDelRow.seriesId, authedUserId).run();
        await cleanupEventSocial(env, peSeriesList.map(function (r) { return r.id; }));
        return json({ ok: true, deletedCount: peSeriesList.length });
      }
      await syncPortalEventToGoogle(env, 'delete', peDelRow, []);
      await env.DB.prepare('DELETE FROM portal_events WHERE id = ?').bind(id).run();
      await cleanupEventSocial(env, [id]);
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  }

  if (resource === 'upload' && request.method === 'POST') {
    var form;
    try { form = await request.formData(); } catch (e) { return json({ error: 'invalid_request' }, 400); }
    var file = form.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') return json({ error: 'no_file' }, 400);
    if (file.type && file.type !== 'application/pdf') return json({ error: 'not_pdf' }, 400);
    var fileId = crypto.randomUUID();
    await env.MYOSOKU_BUCKET.put(fileId, file.stream(), {
      httpMetadata: { contentType: 'application/pdf' }
    });
    return json({ id: fileId });
  }

  return json({ error: 'not_found' }, 404);
}

/* JSON配列として保存されているid一覧（approver2Json・confirmerJson・assigneeJsonなど）に
 * 指定のuserIdが含まれるかどうかを確認する（壊れたJSON・null・配列でない値は「含まれない」扱い）。 */
function jsonIdListIncludes(jsonText, userId) {
  if (!jsonText) return false;
  try {
    var arr = JSON.parse(jsonText);
    /* 2026-12-11 approver2Json・confirmerJson は {id, name, …} の並びなので、id の文字列の並びと両方を見る
     * （以前は文字列だけを見ていたため、承認者2・確認者が添付をダウンロードできなかった）。 */
    return Array.isArray(arr) && arr.some(function (x) { return x === userId || (x && typeof x === 'object' && x.id === userId); });
  } catch (e) {
    return false;
  }
}

/* ワークフロー申請の添付ファイル（/files/wfreq/:id）へのアクセス権を確認する。
 * 申請に関係のない社員が、他人の申請の添付資料をURLから直接見られてしまう問題
 * （コードレビュー指摘4）への対応。許可するのは次のいずれか：
 *  - 自分がアップロードした本人（申請作成前のプレビュー段階も含む。R2のcustomMetadataで判定）
 *  - その添付を参照している申請の申請者・承認者1・承認者2（複数可）・最終承認者・確認者（複数可）
 *  - 管理者
 * 申請がまだ存在しない（アップロード直後でfileNamesにまだ入っていない）場合は、
 * アップロード本人以外には見せない。 */
async function canAccessWorkflowFile(env, fileId, authedUserId, uploadedBy) {
  if (uploadedBy && uploadedBy === authedUserId) return true;
  if (await isAdminUser(env, authedUserId)) return true;
  /* 「再利用する」で同じ添付を持つ申請が複数ある時も、どれか1件の関係者なら見られるよう全件を見る */
  var wfFileRows = await env.DB.prepare(
    "SELECT applicantId, approver1Id, approver2Json, finalApproverId, confirmerJson FROM workflow_requests WHERE fileNames LIKE ?"
  ).bind('%' + fileId + '%').all();
  return (wfFileRows.results || []).some(function (row) {
    if (row.applicantId === authedUserId || row.approver1Id === authedUserId || row.finalApproverId === authedUserId) return true;
    if (jsonIdListIncludes(row.approver2Json, authedUserId)) return true;
    return jsonIdListIncludes(row.confirmerJson, authedUserId);
  });
}

/* タスク添付ファイル（/files/taskfile/:id）へのアクセス権を確認する（上と同様の趣旨）。
 * 許可するのは、アップロード本人・そのタスクの依頼者（requesterId）・担当者
 * （assigneeJson、複数可）・管理者のみ。 */
async function canAccessTaskFile(env, fileId, authedUserId, uploadedBy) {
  if (uploadedBy && uploadedBy === authedUserId) return true;
  if (await isAdminUser(env, authedUserId)) return true;
  var row = await env.DB.prepare(
    "SELECT requesterId, assigneeJson FROM tasks WHERE fileNames LIKE ?"
  ).bind('%' + fileId + '%').first();
  if (!row) return false;
  if (row.requesterId === authedUserId) return true;
  if (jsonIdListIncludes(row.assigneeJson, authedUserId)) return true;
  return false;
}

async function serveFile(pathname, env, authedUserId) {
  if (pathname.indexOf('/files/wfreq/') === 0) {
    var wfFileReqId = decodeURIComponent(pathname.slice('/files/wfreq/'.length));
    if (wfFileReqId.indexOf('/') !== -1) return new Response('Not found', { status: 404 });
    var wfFileObj = await env.MYOSOKU_BUCKET.get('wfreq/' + wfFileReqId);
    if (!wfFileObj) return new Response('Not found', { status: 404 });
    var wfUploadedBy = wfFileObj.customMetadata && wfFileObj.customMetadata.uploadedBy;
    if (!(await canAccessWorkflowFile(env, wfFileReqId, authedUserId, wfUploadedBy))) {
      return new Response('Forbidden', { status: 403 });
    }
    var wfFileName = (wfFileObj.customMetadata && wfFileObj.customMetadata.fileName) || 'file';
    var wfFileHeaders = fileResponseHeaders(wfFileObj.httpMetadata && wfFileObj.httpMetadata.contentType, wfFileName);
    return new Response(wfFileObj.body, { headers: wfFileHeaders });
  }
  if (pathname.indexOf('/files/taskfile/') === 0) {
    var taskFileReqId = decodeURIComponent(pathname.slice('/files/taskfile/'.length));
    if (taskFileReqId.indexOf('/') !== -1) return new Response('Not found', { status: 404 });
    var taskFileObj = await env.MYOSOKU_BUCKET.get('taskfile/' + taskFileReqId);
    if (!taskFileObj) return new Response('Not found', { status: 404 });
    var taskUploadedBy = taskFileObj.customMetadata && taskFileObj.customMetadata.uploadedBy;
    if (!(await canAccessTaskFile(env, taskFileReqId, authedUserId, taskUploadedBy))) {
      return new Response('Forbidden', { status: 403 });
    }
    var taskFileName = (taskFileObj.customMetadata && taskFileObj.customMetadata.fileName) || 'file';
    var taskFileHeaders = fileResponseHeaders(taskFileObj.httpMetadata && taskFileObj.httpMetadata.contentType, taskFileName);
    return new Response(taskFileObj.body, { headers: taskFileHeaders });
  }
  if (pathname.indexOf('/files/eventfile/') === 0) {
    var efReqId = decodeURIComponent(pathname.slice('/files/eventfile/'.length));
    if (!BULLETIN_FILE_ID_RE.test(efReqId)) return new Response('Not found', { status: 404 });
    await ensureSocialSchema(env);
    var efMeta = await env.DB.prepare('SELECT eventId, fileName, contentType FROM event_files WHERE id = ?').bind(efReqId).first();
    if (!efMeta || !(await loadVisibleEvent(env, efMeta.eventId, authedUserId))) return new Response('Not found', { status: 404 });
    var efObj = await env.MYOSOKU_BUCKET.get('eventfile/' + efReqId);
    if (!efObj) return new Response('Not found', { status: 404 });
    return new Response(efObj.body, { headers: fileResponseHeaders(efMeta.contentType, efMeta.fileName || 'file') });
  }
  if (pathname.indexOf('/files/bulletin/') === 0) {
    var bfReqId = decodeURIComponent(pathname.slice('/files/bulletin/'.length));
    if (!BULLETIN_FILE_ID_RE.test(bfReqId)) return new Response('Not found', { status: 404 });
    var bfObj = await env.MYOSOKU_BUCKET.get('bulletin/' + bfReqId);
    if (!bfObj) return new Response('Not found', { status: 404 });
    var bfBy = bfObj.customMetadata && bfObj.customMetadata.uploadedBy;
    if (bfBy !== authedUserId) {
      await ensureBulletinSchema(env);
      if (!(await bulletinFileInUse(env, bfReqId))) return new Response('Not found', { status: 404 });
    }
    var bfName = (bfObj.customMetadata && bfObj.customMetadata.fileName) || 'file';
    return new Response(bfObj.body, { headers: fileResponseHeaders(bfObj.httpMetadata && bfObj.httpMetadata.contentType, bfName) });
  }
  if (pathname.indexOf('/files/wiki/') === 0) {
    var wikiFileId = decodeURIComponent(pathname.slice('/files/wiki/'.length));
    if (wikiFileId.indexOf('/') !== -1) return new Response('Not found', { status: 404 });
    /* Wikiは全社員が閲覧できる設計のため（アップロード・削除のみ管理者限定）、
     * ここでの参加者チェックは行わない。 */
    var wikiRow = await env.DB.prepare('SELECT * FROM wiki_files WHERE id = ?').bind(wikiFileId).first();
    if (!wikiRow) return new Response('Not found', { status: 404 });
    var wikiObj = await env.MYOSOKU_BUCKET.get('wiki/' + wikiFileId);
    if (!wikiObj) return new Response('Not found', { status: 404 });
    var wikiHeaders = fileResponseHeaders(wikiRow.contentType, wikiRow.fileName || 'file');
    return new Response(wikiObj.body, { headers: wikiHeaders });
  }
  /* 物件情報（マイソク）PDF。ここだけは折り返しのURLエンコードされたスラッシュ
   * （%2F）経由で wfreq/ や taskfile/ などのプレフィックス付きキーに
   * すり抜けられないよう、idにスラッシュを含む場合は拒否する
   * （コードレビュー指摘4：「URLの末尾をそのままキーにしていて、フォルダの
   * 制限もない」の対応）。 */
  var id = decodeURIComponent(pathname.split('/').pop());
  if (id.indexOf('/') !== -1) return new Response('Not found', { status: 404 });
  var obj = await env.MYOSOKU_BUCKET.get(id);
  if (!obj) return new Response('Not found', { status: 404 });
  var headers = new Headers();
  headers.set('Content-Type', 'application/pdf');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', 'private, max-age=0, must-revalidate');
  return new Response(obj.body, { headers: headers });
}

export default {
  async fetch(request, env, ctx) {
    /* 以前はこの最外周にtry/catchが無く、どこかで想定外の例外が起きると
     * Cloudflareダッシュボードに生のエラーとして記録されるだけで、利用者には
     * 素っ気ないエラー画面が返っていた（コードレビュー「エラー処理」指摘）。
     * ここでまとめて受け止め、/api/・/files/ へのリクエストにはJSONで、それ以外
     * にはシンプルなエラーページを返す。内側のハンドラ呼び出しは、ここで確実に
     * 例外を拾えるよう return await の形にしている（reviewの指摘どおり、
     * 単なる return handleApi(...) だと、ここのtry/catchでは拾えないため）。 */
    try {
      return await handleFetch(request, env, ctx);
    } catch (e) {
      /* Cloudflareダッシュボード・wrangler tailで原因を追えるよう、必ずログに残す
       * （ここで握りつぶして何も出さないと調査できなくなるため）。 */
      console.error('unhandled error:', e && e.stack ? e.stack : e);
      var errUrl = new URL(request.url);
      if (errUrl.pathname.startsWith('/api/') || errUrl.pathname.startsWith('/files/')) {
        return json({ error: 'server_error' }, 500);
      }
      return new Response('エラーが発生しました。時間をおいて再度お試しください。', {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  },

  /* 日程アンケートの締切前日リマインド用のCron Trigger（wrangler.tomlの[triggers]参照）。
   * 1件でも失敗しても他の定期処理やリクエスト処理には一切影響しない。 */
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDuePollReminders(env).catch(function (e) {
      console.error('scheduled poll reminder error:', e && e.stack ? e.stack : e);
    }));
  }
};

async function handleFetch(request, env, ctx) {
  var url = new URL(request.url);
  var pathname = url.pathname;

  if (pathname === '/api/login' && request.method === 'POST') {
    return await handleLogin(request, env);
  }
  if (pathname === '/api/logout' && request.method === 'POST') {
    return await handleLogout();
  }
  if (pathname === '/api/auth/users' && request.method === 'GET') {
    return await handleAuthUsersList(env);
  }
  if (pathname === '/api/auth/set-password' && request.method === 'POST') {
    return await handleSetPassword(request, env);
  }
  if (pathname === '/api/auth/google/callback' && request.method === 'GET') {
    return await handleGoogleAuthCallback(request, env);
  }

  var authed = await isAuthed(request, env);

  if (pathname === '/api/auth/google/start' && request.method === 'GET') {
    if (!authed) return Response.redirect(new URL('/', request.url).toString(), 302);
    return await handleGoogleAuthStart(request, env, authed);
  }

  if (pathname.startsWith('/api/')) {
    if (!authed) return json({ error: 'unauthorized' }, 401);
    return await handleApi(pathname, request, env, authed);
  }

  if (pathname.startsWith('/files/')) {
    if (!authed) return new Response('Unauthorized', { status: 401 });
    return await serveFile(pathname, env, authed);
  }

  // ページ本体のルーティング（未ログインなら常にログインページを返す）。
  // ただし画像などの実ファイルが public/ に存在する場合は、ログイン状態に
  // 関わらずそのファイルをそのまま返す（index.html/login.htmlへの
  // 強制書き換えで画像が壊れて見えてしまうのを防ぐ）。
  if (!authed) {
    if (pathname !== '/' && pathname !== '/index.html' && pathname !== '/login.html') {
      var staticResp = await env.ASSETS.fetch(request);
      if (staticResp.status !== 404) return staticResp;
    }
    return await env.ASSETS.fetch(new Request(new URL('/login.html', request.url), request));
  }
  if (pathname === '/login.html') {
    return Response.redirect(new URL('/', request.url).toString(), 302);
  }
  if (pathname !== '/' && pathname !== '/index.html') {
    var staticResp2 = await env.ASSETS.fetch(request);
    if (staticResp2.status !== 404) return staticResp2;
  }
  return await env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
}
