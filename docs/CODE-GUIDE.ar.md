# دليل كود VERT (اقراه الأول)

برنامج عربي (RTL) لإدارة مشاريع التشطيب. React 18 + TypeScript + Vite (موقع ثابت) فوق Supabase (قاعدة بيانات، دخول، ملفات، Realtime، دالتين Edge: واحدة للإدارة وواحدة للإشعارات). مستضاف على Cloudflare Pages. النسخة الإنجليزية: `CODE-GUIDE.md`. خلّي الملفين جوه المشروع وحدّثهم لما تغيّر الهيكل.

## القاعدة الأهم
الحماية في قاعدة البيانات (سياسات RLS + دوال SECURITY DEFINER) مش في الشاشة. إخفاء زرار شكل بس. لو هتغيّر مين يشوف أو يعمل إيه، غيّر في migration وشغّل اختبارات العزل.

## خريطة الملفات
- `src/main.tsx` و`App.tsx`: نقطة البداية والمسارات وحماية المسار حسب الدور.
- `src/styles.css`: كل الـCSS (خصائص منطقية للـRTL، والوضع الداكن بـ `[data-theme=dark]`).
- `src/auth/`: الجلسة والدور.
- `src/lib/api/`: **كل** النداءات على قاعدة البيانات والملفات والـRPC. الصفحات مبتكلمش supabase مباشرة. كل مجال في ملف (people, units, chat, reports, finance, suppliers, catalogs, craftsmen, announcements, exports) و`index.ts` بيجمعهم في كائن `api` واحد، فالاستدعاء بيفضل `api.something()`. ضيف النداء الجديد في ملف مجاله. `util.ts` فيه `ok()` و`friendlyError.ts` رسائل الأخطاء.
- `src/lib/types.ts` الأنواع، `i18n/` فيه `ar.ts` و`en.ts` (كل النصوص، نفس المفاتيح ويتأكد منها الـtype check) و`index.ts` (اختيار اللغة وتنسيق الأرقام والتواريخ والفلوس)، `live.ts` التحديث اللحظي، `push.ts` الإشعارات، والباقي مساعدات (xlsx بيتبني في المتصفح).
- `src/components/`: أجزاء متكررة. `src/pages/`: شاشة لكل ملف، `pages/unit/` تابات الوحدة، `pages/manager/` شاشات المدير.
- `public/`: PWA (manifest وsw.js والأيقونات و_headers).
- `supabase/migrations/`: من 001 لـ042 بالترتيب. **ممنوع تعديل migration اتطبق**، اعمل رقم جديد.
- `supabase/functions/admin-users` (إنشاء مستخدمين وتغيير كلمات السر) و`push-send` (إرسال الإشعارات).
- `local-dev/`: بيئة الاختبار المحلية وكل الاختبارات. `scripts/`: استرجاع وبيانات تجريبية. `docs/`: الدليل ده.

## الأدوار
مدير، مهندس (مدير مشروع)، مشرف (يشوف كل معلومات الوحدات ما عدا الفلوس)، محاسب، عميل، مهندس فني. الدور في `profiles.role`. المهندس يشوف وحداته بس ومايشوفش أرقام. العميل يشوف وحدته بس. مدير المشروع يعيّن الصنايعية على وحداته بس.

## الملفات (Storage)
Bucket واحد، وأول جزء من المسار بيحدد الصلاحية: `avatars` و`chat` و`deposits` و`purchases` و`unitphotos` و`announcements`. القواعد في دالتين `storage_can_read/storage_can_write`. لإضافة مسار جديد اعمل migration بتعدّل الدالتين بـ `pg_get_functiondef` + `replace` (شوف 030 و041 و042) ومتستبدلش الدالة كلها.

## مميزات محتاجة شرح
- **التوقف المالي**: لو رصيد الوحدة أقل من حد الأمان، تقارير الشغل الجديد بتتمنع (trigger).
- **طرق الدفع** (026): طريقة الدفع مبتتفعلش إلا لما بياناتها تكمل.
- **سجل الفواتير** (024): كود تلقائي `INV-000001` ومينفعش تعديل أو حذف.
- **الإعلانات** (041، 042): جدول `announcements` (الوسائط jsonb، حد أقصى 10 ملفات و3 فيديو و15 ميجا للفيديو، مدة الشريحة، شكل العرض، الجمهور all أو team) و`announcement_settings` (المفتاح الرئيسي).
- **الإشعارات** (040): trigger في القاعدة ← pg_net ← دالة `push-send` ← الجهاز. المفتاح الخاص في أسرار الدالة بس.
- **اللحظي** (020، 039): `lib/live.ts`.
- **تطبيق الأندرويد**: غلاف TWA للموقع (مشروع منفصل)، وملف `/.well-known/assetlinks.json` لازم يفضل على الموقع.

## إزاي تضيف ميزة
1. محتاج بيانات أو صلاحية جديدة؟ migration جديد (جدول وسياسات RLS وRPC) وفعّل RLS على كل جدول.
2. ضيف النداء في الملف المناسب في `lib/api/` والأنواع في `types.ts`.
3. ضيف النص عربي وإنجليزي في `lib/i18n/ar.ts` و`en.ts`.
4. اعمل الشاشة وسجّل المسار في `App.tsx` لو جديدة.
5. اكتب اختبار في `local-dev/` وشغّل الاختبارات.

## التشغيل والاختبار محليًا
```
npm install && (cd local-dev && npm install)
npm run typecheck && npm run lint && npm run format:check
VITE_SUPABASE_URL=http://localhost:54340 VITE_SUPABASE_ANON_KEY=local-anon npm run build
npm test   # بيبني على الباك إند المحلي ويشغّل كل الاختبارات المعتمدة (~15 دقيقة)
# أو واحد واحد: cd local-dev && node test-rls.mjs   # وكمان test-roles وtest-e2e-bc وtest-e2e-a وtest-v41..v49 وtest-payments وtest-deposit وtest-settings
```
قبل كل تشغيل اقفل أي postgres/postgrest/node/chrome شغال وامسح `local-dev/pgdata/postmaster.pid`. `local-dev/chain6.sh` بيشغّل سلسلة اختبارات. بعض الاختبارات القديمة (زي `test-suppliers.mjs` و`test-settings.mjs`) قديمة وفشلها مش معناه عطل.

## النشر (Cloudflare Pages مشروع `vert-projects`)
1. خد نسخة من القاعدة وسجّل أعداد الصفوف.
2. طبّق الـmigrations الجديدة على Supabase بالترتيب.
3. اعمل `.env.production.local` فيه `VITE_SUPABASE_URL=https://ssqlnayekqcrhpvbkjpa.supabase.co` ومفتاح anon (عام). مش مفتاح service-role أبدًا.
4. `npm run build` وتأكد إن `dist` فيه رمز المشروع ومفيهوش `54340`.
5. `npx wrangler pages deploy dist --project-name vert-projects --branch main` (محتاج `CLOUDFLARE_API_TOKEN`).
6. افتح الموقع. المستخدم اللي شايف شاشة قديمة يقفل البرنامج تمامًا ويفتحه.
الأسرار (التوكنات والـkeystore ومفتاح service) متتحطش في الملفات أبدًا.

## تنسيق وجودة الكود
Prettier (`npm run format`) وESLint (`npm run lint`). شغّلهم قبل أي تعديل جديد. ملفا `ar.ts` و`en.ts` بيستدعوا `fmtMoney` من `i18n/index.ts` والعكس (استيراد دائري آمن لأنه بيتستخدم جوه دوال وقت التشغيل بس).
