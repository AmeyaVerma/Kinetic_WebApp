# claude/project-thread-q0iphj: every port in the sea port master of RKS and Kinetic

siddharth, 2 January 2027: "add all ports to the ports list/master", with country and code, for RKS and Kinetic. Fedrex was not asked for and is unchanged.

## What changed
- Every port of the official UN list (UN/LOCODE, function 1: sea, river and canal ports) for both companies: 17,551 codes. RKS goes from 27 to 17,558 ports, Kinetic from 735 to 17,555. Airports and inland places without a port are not in it. ICDs have their own master and are untouched.
- A port that is there already keeps its name. A new one has the trade's name (Fujairah, Antwerp, Mumbai), typed on any keyboard, and never the name of another port: a second one carries its state, country or code ("Venice, LA").
- New field "Also called": Kinetic's Genova is found as Genoa, Nhava Sheva as JNPT, Mumbai as Bombay.
- The website reads at most 1,000 rows at a time, so nothing reads the whole port list any more: the port boxes ask the database for what is typed (big ports first, country shown), and BLs, sheets and lists read the big ports plus the ones bookings use. Without this a BL number could miss its port once the list is long.
- Master data, Sea ports: 200 at a time with "Show more", search by other names, Excel of all.
- Missing codes filled: Mombasa KEMBA, ICD Embakasi KEEMB, ICD Tumb INSAJ (INSAJ6 with Indian customs).

## Order (it matters)
1. SQL `4120_ports_long_list.sql`. Changes nothing anybody sees.
2. The website.
3. Run by itself: `select net.http_get('https://www.shippingdesk.in/data/ports-un-locode.tsv', timeout_milliseconds := 30000);` and wait ten seconds.
4. SQL `4121_ports_un_list.sql`. It takes the fetched list only when it is the same to the letter (md5), and stops otherwise with nothing changed. Expect kinetic 17,555 and rks 17,558. If the confirmation times out, look first: `select count(*) from sea_ports where from_list is not null` (34,351 when it went in).

Never 4121 before the website is live. No function to deploy.

## Tested
- On a local PostgreSQL with the live rows of sea_ports (read on 2 January) and the live text of `_lc_port`, `_bl_learned_value` and `bk_port_is_indian`: 4120, 4121, a wrong file refused, a second run refused, both undos (a port in use is kept). The load takes about 1 second there; live has the audit trigger on top (about 35,000 audit rows).
- 7,388 ways of writing the ports of before (name, "NAME, COUNTRY", "PORT OF NAME"...) give the same port for the local charges, the same India or not, and the same answer of the BL reader as before.
- `tests/ports/ports-list.test.mjs` (33 checks), bl-maker, kl-bl-checks, odex. Type check of the changed files.

## Not tested
- The packages were not installed here: run the full check and the build. No page was opened in a browser: look at New booking (RKS and Kinetic), Kinetic's BL maker, Master data > Sea ports, Settings > Ports of ours, Local charges > Add a port.

## Undo
`4121_undo.sql` (ports used since stay, and are named), then the website, then `4120_undo.sql`.

## Left as it is, for siddharth
RKS has Venice twice: "Venice" (ITVCE, one booking) and "VENEZIA" (no code, one booking). RKS also has three test ports (ROLE TEST PORT, Zzz Test Port Admin, Zzz Test Port Three).
