# Freight certificate: terms from the House BL only; RKS sign and stamp at the foot

Asked by siddharth, 1 Jan 2027 (booking RKSF2627000033: HBL Collect, MBL Prepaid, the certificate said Prepaid).

- Freight terms on the certificate are the HBL freight terms of the booking, never the MBL's. RKS, and Kinetic freight forwarding, which shares the code. Kinetic NVOCC is not touched.
- A saved draft, a re-issue and a copy of an earlier certificate take the HBL terms too. The box is read only: change the terms on the booking. Without HBL terms the certificate is not issued, and the window says so.
- RKS only, layout: the sign and stamp stand at the bottom right, right above "For RKS Global Logistics Private Limited", 85 pt wide. "Issued by", "Authorised signatory" and "To verify" are not printed. Kinetic's layout stays.

**Live steps:** the website only. No SQL, no edge function.

**Before release, look at:** RKS Company settings, that the signature picture (signature-20261230.png) is siddharth's round RKS stamp with his sign. The picture could not be opened from here.

**After release:** issue the certificate of RKSF2627000033. Number RKS/FC/2026-27/0001 was only a preview and may already be with the customer on a PDF signed by hand, so this booking has to be the first one issued.

**Tested:** type check, lint, build, the quick tests (those that need the live test admin login could not run here); the certificate rendered with 1, 70 and 110 containers and signed by the real stampCertificate code. **Not tested:** the window on screen, and signing on the live server.
**Known:** when the containers fill the page exactly (about 70), the stamp stands alone on page 2.

**Roll back:** revert the merge commit.
