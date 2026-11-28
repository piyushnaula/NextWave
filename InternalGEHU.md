# Internal GEHU — how Graphic Era Hill University is organised, and how NextWave should model it

Researched 27 Nov 2026 from the university's public website. Purpose: give NextWave a structure that
follows the real university instead of an assumed one.

## 0. Read this first

**What this document is.** A record of what GEHU publishes about itself, followed by a proposal for
how to map it into NextWave.

**What it is not.** It is not the university's internal operating manual. A university does not
publish its approval chains, office workflows, fee ledgers or ERP data model. Roughly half of what a
"complete internal architecture" needs is not on the public web, and nothing here should be read as
filling that half in. Section 9 lists exactly what is missing and who to ask.

**Confidence labels used below**

| Label | Meaning |
|---|---|
| **Published** | Stated on an official `gehu.ac.in` page that was read for this document. Source linked. |
| **Published, inconsistent** | Official pages disagree with each other. Both versions are shown. |
| **Regulatory** | Required of every Indian university by UGC or law. That GEHU has it is expected, but GEHU's own version was not found. |
| **Not found** | Looked for and not on the pages read. Needs the university. |
| **Proposal** | My design suggestion for NextWave. Not a fact about GEHU. |

**Two warnings about the sources**

1. *Graphic Era Hill University (GEHU)* and *Graphic Era (Deemed to be University) (GEU)* are separate
   institutions under the same group. GEHU's own pages mix the names: the Haldwani rules page says
   "GRAPHIC ERA UNIVERSITY", and the alumni link points to `geu.almaconnect.com` in one menu and
   `gehu.almaconnect.com` in another. Listing sites (Collegedunia, Careers360) confuse the two often.
   Only `gehu.ac.in` was used for facts here.
2. The **Graphic Era Hill University Act, 2011** (Uttarakhand Act No. 12 of 2011) is the legal source
   for officers, authorities and their powers. **It could not be opened**: the High Court copy
   returned 404, India Code returned 403, and the Indian Kanoon mirror did not resolve. Everything
   about legal powers below therefore comes from the university's web pages, not from the Act. Get a
   copy of the Act and the university's Statutes and Ordinances from the Registrar's office; they
   outrank this document.

---

## 1. Identity and legal basis

| Fact | Status | Source |
|---|---|---|
| Private university, established 2011, headquartered in Dehradun | Published | [gehu.ac.in](https://gehu.ac.in/) |
| Established under the Graphic Era Hill University Act, 2011 (Uttarakhand Act No. 12 of 2011, in force 28 Apr 2011; amended 2013, 2016, 2020) | Search result only; Act text not read | [India Code entry](https://www.indiacode.nic.in/handle/123456789/5021) |
| Sponsoring body: Graphic Era Educational Society (GEES), a non-profit; site says established 1993 | Published | [Bhimtal home](https://gehu.ac.in/bhimtal/) |
| Recognised under Section 2(f) of the UGC Act; member of AIU | Secondary sources only | [Wikipedia](https://en.wikipedia.org/wiki/Graphic_Era_Hill_University) |
| NAAC grade | **Unresolved.** Some listings say A+, but that grade may belong to the deemed university (GEU), not GEHU | Check the NAAC list directly |

---

## 2. Campuses

One university, **three self-contained campuses** (Published, [gehu.ac.in](https://gehu.ac.in/)):

| Campus | Address | Site |
|---|---|---|
| Dehradun (head office) | Bell Road, Clement Town, Dehradun 248002 | [/dehradun/](https://gehu.ac.in/dehradun/) |
| Bhimtal | SatTal Road, Bhimtal, Nainital 263136 | [/bhimtal/](https://gehu.ac.in/bhimtal/) |
| Haldwani | Tularampur, Bareilly Road, Beriparao, Haldwani 263139 | [/haldwani/](https://gehu.ac.in/haldwani/) |

How they relate (Published):
- **Shared at university level:** one Vice-Chancellor, one Registrar, one Controller of Examinations,
  one Finance Officer, one set of statutory bodies.
- **Per campus:** a **Director**, and at least at Bhimtal and Haldwani a **Dean of Academics**.
- Campus Directors sit on the university's Board of Management and Academic Council.
- Each campus runs a different set of schools and programmes (section 4).

**Consequence for NextWave:** *Campus* is a real level between University and School. The current
tree (University → Course → Year → Section) has no place for it.

---

## 3. Governance

### 3.1 Statutory bodies (Published)
Source: [Statutory Bodies, Dehradun](https://gehu.ac.in/dehradun/about-us/statutory-bodies/) and its
sub-pages. The pages list composition; **none states functions or powers**.

| Body | Chair | Secretary | Who sits on it |
|---|---|---|---|
| **Board of Governors** | Not named on the page (search summary of the Act says the Chancellor chairs) | Vice-Chancellor, as Member Secretary | President; 2 academicians nominated by the Visitor; 2 nominated by the State Government; Secretary, Higher Education, Govt. of Uttarakhand (or nominee); 3 nominated by the President; 5 nominated by the Sponsoring Body |
| **Board of Management** | Not named | Registrar | Vice-Chancellor; Pro Vice-Chancellor; 5 nominees of the Sponsoring Body; State Higher Education Secretary or nominee; up to 3 Deans/Directors on rotation (currently the two campus Directors and the Dean Academics, Haldwani); 2 professors; Finance Officer |
| **Academic Council** | Vice-Chancellor | Registrar | Pro Vice-Chancellor (co-chair); Dean, School of Pharmacy; campus Directors; Principal, College of Nursing; Controller of Examinations; Dean Research and Innovation; 3 external academicians (3-year term); from each school: 2 HODs, 2 professors, 2 associate professors, 1 assistant professor (2-year terms, on rotation) |
| **Planning Board** (also titled Planning and Monitoring Board) | Vice-Chancellor | Registrar | 3 external experts incl. one Board of Governors nominee; campus Directors; Director Infrastructure Development; Dean, School of Pharmacy |
| **Research and Consultancy Board** | Vice-Chancellor | Not filled in on the page | Campus Directors; Registrar; 2 external experts; 3 HODs incl. the associate dean for Ph.D. work |
| **Board of Examination** | Vice-Chancellor | Controller of Examinations | All Deans and HODs; Principals and Directors |

### 3.2 Officers (Published, 27 Nov 2026 — verify before relying on names)
Sources: [Officers, Dehradun](https://gehu.ac.in/dehradun/about-us/officers-of-the-university/),
[Officers, Bhimtal](https://gehu.ac.in/bhimtal/about-us/officers-of-the-university/), statutory pages.

| Office | Holder as published | Notes |
|---|---|---|
| President | Prof. (Dr.) Kamal Ghanshala | Titled "President, GEHU" on one page and "President, Graphic Era Group of Institutions" on others |
| Chancellor | Not named anywhere read | |
| Visitor | Referred to, not named | Usually the Governor in a state private-university Act; **not verified** |
| Vice-Chancellor | Prof. (Dr.) Tabassum Naqvi | Search results also showed older pages with other names; the campus pages agree on this one |
| Pro Vice-Chancellor | Post listed, no name | |
| Registrar | Post listed, no name on pages read | `registrar@gehu.ac.in` is published |
| Controller of Examinations | Dr. Utpal Kumar Debnath | |
| Finance Officer | Mr. Bhupendra Negi | |
| Dean Research and Innovation | Dr. Teekam Singh | |
| Director Infrastructure Development (Dehradun) | Prof. Subhash Gupta | |
| Director, Bhimtal Campus | Col. Anil Kumar Nair (Retd.) | Spelled three ways across pages |
| Director, Haldwani Campus | **Inconsistent:** statutory pages say Dr. M C Lohani; the Haldwani home page says Prof. Dr. Manish Kumar Bisht | One page also labels Dr. Lohani "Dehradun Campus" |
| Dean of Academics, Bhimtal | Prof. (Dr.) Pramod S. Nair | |
| Dean Academics, Haldwani | Post listed, no name | |
| Placement Officer | Dr. Anil Desai | Listed for both Dehradun and Bhimtal |
| Ombudsman (student grievances) | Prof. (Retd.) P. P. Pathak | `ombudsman@gehu.ac.in` |
| ICC Chairperson (Dehradun) | Dr. Nisha Chandran | |

**Not found on any page:** Proctor / Chief Proctor, Dean Students' Welfare, Librarian, Chief Warden,
heads of Admissions, IT/ERP, Transport, HR. These offices almost certainly exist; they are not
published.

---

## 4. Academic structure

### 4.1 Units per campus (Published; names exactly as the menus give them)

**Dehradun** — [academics](https://gehu.ac.in/dehradun/academics/)
- Departments: Computer Science and Engineering; Electronics and Communication Engineering;
  Mechanical Engineering; Civil Engineering; English
- Schools: Management; Computer Application; Commerce; Agriculture; Pharmacy; Design; Law;
  Allied Sciences; Media and Mass Communication
- Other units: B.Voc in Accounting & Finance (BFSI); PDP (personality development)
- Also named on governing-body pages: School of Vocational Studies, School of Humanities & Allied
  Sciences, School of Computing, Department of Industrial and Visual Communication Design,
  Mathematics, Chemistry, Environmental Science, Fine Arts, and a separate **"B.Tech First Year"** unit

**Bhimtal** — [home](https://gehu.ac.in/bhimtal/)
- Computer Science and Engineering; Mechanical; Civil; Electronics and Communication; Management;
  Computer Application; Commerce; Pharmacy; Nursing (Graphic Era College of Nursing); Polytechnic;
  Allied Sciences; Department of Personality Development

**Haldwani** — [home](https://gehu.ac.in/haldwani/)
- Computer Science and Engineering; School of Management; Computer Science and Applications;
  Hospitality Management; Commerce; Media and Mass Communication; Allied Science

Things the software must cope with:
- **"School" and "Department" are used loosely.** Engineering branches are "Departments" with no
  published parent school; Management is a "School" with an "HOD". Do not hard-code a strict
  School → Department rule.
- **A constituent college exists** (College of Nursing, Bhimtal) with a Principal, not an HOD.
- **First-year B.Tech is run as its own unit**, separate from the branch departments.
- **Service units teach across programmes** (English, Mathematics, PDP). A teacher's home unit is not
  the unit that owns the students.

### 4.2 Programmes (Published in enquiry forms — levels inferred from names, durations not published)

| Level | Dehradun | Bhimtal | Haldwani |
|---|---|---|---|
| Diploma | CSE, Civil, Mechanical, Automobile | CSE, Civil, Mechanical | Fire Safety |
| UG | B.Tech (CSE and variants incl. AI & ML, Cloud; Civil; Mechanical and variants), BCA, B.Sc IT, B.Sc CS Hons, BBA, B.Com Hons, BA English, BA LLB, BBA LLB, B.Pharm, BJMC, B.Voc, B.Sc Agriculture | B.Tech (CSE, Civil, ECE, Mechanical, with Hons variants), BCA, B.Sc IT, BBA, B.Com Hons (incl. ACCA-integrated), B.Sc Nursing, B.Pharm | B.Tech CSE (incl. Hons), BCA, B.Sc IT, BBA, B.Com Hons, BJMC, B.Sc Animation and Gaming, Bachelor of Hotel Management |
| PG | MCA, MBA, MBA Agri Business, M.Com, MA English, MA JMC, M.Pharm, M.Sc (Agronomy, Horticulture, Genetics) | MCA, MBA | M.Tech CSE, MCA, MBA, MBA Agri Business |
| Doctoral | "doctoral programs" mentioned, none named | — | — |

Treat this as indicative. The dropdowns look partly shared between campuses; the authoritative list is
the admission brochure and the fee-structure pages.

### 4.3 The academic cycle (Published)
Sources: [academic calendar](https://gehu.ac.in/dehradun/academics/calendar/),
[exam portal](https://gehu.ac.in/dehradun/exam-portal/).

- **Semester system.** Odd semesters (I, III, V, VII, IX) run **July–December**; even semesters
  (II, IV, VI, VIII, X) run **January–July**. Semester IX and X exist, so some programmes last five years.
- **Calendars differ by cohort:** first semester has its own calendar, separate from III–IX.
- **MBA is on trimesters**, not semesters.
- **Pharmacy has "Sessional" exams** (Sessional-II is named), following its own pattern.
- **Lateral entry** students exist (named in exam notices).
- **Exam events published:** "Term Evaluation Theory", "End Term … Regular Examination",
  "End-Semester Practical and Theory Examinations", with **shift-wise seating plans** per exam.
- **Students register for each semester** on an announced date.
- **National systems in use:** Academic Bank of Credits (ABC), DigiLocker–NAD, NPTEL (all linked from
  the student area).

**Not found:** credit rules, grading scale, SGPA/CGPA formula, internal vs end-term weightage, back
paper / supplementary rules, re-evaluation, promotion rules. The scholarship policy does confirm an
**SGPA** exists and uses a **7 SGPA** renewal threshold, so grading is on a 10-point style scale.

---

## 5. Rules that are published

Most come from one page, [Haldwani rules](https://gehu.ac.in/haldwani/rules/). **The Dehradun and
Bhimtal rules pages do not exist (404)**, so whether these apply university-wide is unconfirmed.

| Area | Rule as published |
|---|---|
| Attendance | "Minimum physical attendance required is 75%". A student below it "may be debarred from appearing in the examinations". No relaxation "on any ground". |
| Registration | Report on the announced registration date each semester; no excuse for delay. |
| Fees | Deposit on time. "Fee once paid is not refundable". Exam-fee changes are binding. A separate [refund policy PDF](https://ddn.gehu.ac.in/uploads/doc/fee-refund-policy-1.pdf) exists (not read). |
| Dress and ID | Uniform required; casual wear two days a week; no class without uniform; ID card carried always. |
| Activities | Each student should take part in at least one extracurricular activity. |
| Hostel | Fee paid in advance per session; no refund on expulsion; no electrical appliances; no room change without the warden's written permission; no smoking, intoxicants or gambling; morning assembly. |
| Ragging | Prohibited; punishments include cancellation of admission, suspension, rustication, expulsion. No committee or helpline is named on the page. ([Dehradun](https://gehu.ac.in/dehradun/?p=9645), [Bhimtal](https://gehu.ac.in/bhimtal/anti-ragging/)) |
| Jurisdiction | Disputes subject to Dehradun courts. |

**NextWave already matches one of these:** the default low-attendance warning is 75%, the published minimum.

### Scholarships and concessions (Published)
Source: [scholarships](https://gehu.ac.in/dehradun/scholarships/).

| Type | Rule |
|---|---|
| Academic (merit) | Based on the qualifying exam. Renewed each semester only with at least **7 SGPA and no backlog**. |
| Female candidates | 10% on net tuition fee |
| Wards of defence personnel | 5% |
| Loyalty (UG from a Graphic Era institution) | 10% |
| Sibling | 7.5% (sibling is a current student) or 5% (sibling is an alumnus) |
| Stacking | Academic plus at most 3 others, applied in descending value |
| Annual payment | Extra 5% for paying the year at once, applied after stacking |

This is the best-documented internal rule set found, and it is precise enough to implement.

---

## 6. Student services and committees

| Service / body | What is published | Status |
|---|---|---|
| Admissions | Merit-based on the qualifying exam, fully online at [apply.gehu.ac.in](https://apply.gehu.ac.in/); an "Admission Department" at Dehradun | Published |
| Examinations | Controller of Examinations; exam portal with schedules and seating plans | Published |
| Fees / Finance | Finance Officer; per-programme fee pages; numbered fee notices (e.g. "Notice No. 35", a scanned PDF) | Published; fee heads and amounts not read |
| Placements | "Placement Team", "Corporate Resource Cell", a Placement Officer. No published registration or eligibility process | Published, thin |
| Library | Digital library on Knimbus ([gehu.knimbus.com](https://gehu.knimbus.com/)) | Published |
| Hostel | Separate boys' and girls' hostels, mess, warden; hostel fee pages for Dehradun and Bhimtal only | Published |
| Transport | University buses for day scholars for a fee | Published (text is copied between campus pages) |
| Research | Research and Consultancy Board; Dean Research; an associate dean for Ph.D. work | Published |
| International | An "International" section per campus | Published, not read |
| Internal Complaints Committee | Exists per campus; Dehradun chairperson named; set up by Office Order No. 180 | Published |
| Grievance redressal | Ombudsman named; form is inside the ERP | Published |
| IQAC | Page exists; only an Institutional Development Plan 2025-26 to 2030-31 is linked | Published, no detail |
| Anti-ragging committee and squad | Required by UGC regulations | Regulatory; not found |
| Student clubs, NCC, sports, annual fest (Grafest) | Named in campus-life pages | Published |
| RTI, NIRF | Pages exist | Published, not read |
| Alumni | AlmaConnect portal | Published |
| Proctorial board, Dean Students' Welfare, medical centre, IT cell, HR | — | Not found |

---

## 7. Systems the university already runs (Published)

| System | Address | Used for |
|---|---|---|
| Student ERP | `student.gehu.ac.in` | Labelled both "ERP" and "Fee Payment" |
| Staff / grievance ERP | `erp.gehu.ac.in` | Grievance form sits behind this login |
| Admissions | `apply.gehu.ac.in` | Applications |
| Exam portal | `gehu.ac.in/<campus>/exam-portal/` | Schedules, seating plans |
| Digital library | `gehu.knimbus.com` | E-resources |
| Email | Microsoft 365 login linked from the footer | Institutional mail (the page does not confirm it is GEHU's tenant) |
| Alumni | `gehu.almaconnect.com` | Alumni network |
| National | ABC, DigiLocker–NAD, NPTEL | Credits, certificates, courses |

What the ERP stores, how it is structured, and whether it has an API are **not public**. One blog
describing "ERP GEHU" features names a different university in its text and was discarded.

---

## 8. Proposal — mapping this onto NextWave

Everything in this section is a design proposal.

### 8.1 Where the current model differs from the real university

| Real GEHU | NextWave today | Gap |
|---|---|---|
| University → **Campus** → School/Department → Programme → Batch → Semester → Section | University → Course (nestable) → Year → Section | No campus level; "Course" stands in for school, department and programme at once |
| Programme has a level (Diploma/UG/PG/PhD), a duration, and a term type (semester / trimester) | Not modelled | Needed for MBA trimesters, 5-year programmes, lateral entry |
| Semester is a first-class thing (registration, calendar, exams, fees all hang off it) | "Year" node only; period maths assumes one semester | No odd/even session, no per-semester enrolment |
| Teachers belong to a home department and teach across programmes | Teacher → branches + can-teach subjects | Close; home department is missing |
| Many staff kinds: Director, Dean, HOD, Principal, Controller of Examinations, Registrar, Finance Officer, Placement Officer, Warden, Librarian, office staff | Four roles: STUDENT, FACULTY, HEAD, ADMIN | One "ADMIN" covers every office |
| Campus Director and Dean Academics have campus-wide scope | HEAD scoped to a course | No campus-scoped role |

### 8.2 Recommended structural changes, in order

1. **Add `CAMPUS` as a unit type** under the university. Every school, section, user, announcement
   target and report then has a campus. This is the single most valuable change: three campuses with
   different programmes cannot share one flat tree.
2. **Split "Course" into two ideas:** an *academic unit* (School, Department, College) that owns
   staff, and a *programme* (B.Tech CSE, MBA) that owns students. Keep nesting, since the real naming
   is inconsistent.
3. **Make the term explicit:** `AcademicSession` (2026-27) → `Term` (odd / even, or trimester 1–3)
   with dates per programme group. Attendance percentages, reports and warnings should be computed
   per term, which is also what the 75% rule means.
4. **Replace the single ADMIN with scoped staff positions.** Keep the four *categories* for access
   control, and add a *position* with a scope:

   | Position | Scope | Category |
   |---|---|---|
   | Vice-Chancellor, Registrar, Controller of Examinations, Finance Officer | University | ADMIN-like, read-mostly for most |
   | Campus Director, Dean Academics | Campus | HEAD-like over the campus |
   | Dean / HOD / Principal | School or department | HEAD |
   | Faculty | Assigned classes | FACULTY |
   | Office staff (admissions, exam cell, accounts, hostel, library, placement) | Their office and campus | STAFF (new) |
   | System administrator | Platform | ADMIN |

   The student/staff separation built in design 09 already fits: all of these are staff accounts
   created by an admin.
5. **Notices with numbering.** The university issues numbered notices ("Notice No. 35"). Announcements
   could carry an issuing office and a running number per office and year.

### 8.3 What to build, and what not to

You asked for one product that handles most of the university's work without depending on others. I
would not aim at that, and here is the reasoning.

| Area | Recommendation | Why |
|---|---|---|
| Communication, announcements, numbered notices, acknowledgement | **Own it** | Already built; no official system does this well |
| Class attendance, appeals, shortage lists for the exam cell | **Own it** | Already built; the 75% rule gives it a real purpose |
| Online classes, canvas | **Own it** | Already built |
| Timetable, academic calendar, semester registration status | **Build next** | Small, and everything else depends on terms |
| Grievance and ICC intake with tracking | **Good candidate** | Currently a form behind an ERP login; process is regulated and simple |
| Hostel leave / gate pass, room allocation | **Candidate, per campus** | Self-contained, clear owner (warden) |
| Placement drives: registration, eligibility, shortlists | **Candidate** | Self-contained; needs CGPA from the ERP |
| Scholarship eligibility check | **Candidate** | Rules are published and exact (section 5) |
| Fee collection, receipts, ledgers | **Do not own; integrate** | Money, audit and reconciliation; the ERP and a payment gateway already do it; a mistake is a financial incident |
| Examinations: results, grade sheets, degrees | **Do not own; integrate** | The Controller of Examinations' statutory record; feeds ABC and DigiLocker |
| Admissions | **Do not own** | Separate funnel, already online |
| HR and payroll | **Do not own** | Salary data, statutory filings |
| Library | **Do not own** | Vendor system already in place |

The line is: **own the daily teaching-and-communication loop; read from the systems of record**
(students, fees paid, results) rather than replacing them. A student project that replaces the fee
ledger of a university will not be adopted, however good the code; one that makes the 75% attendance
rule, notices and grievances work properly might be.

### 8.4 Questions to settle before building any of 8.2
- **Who is the user who decides adoption?** A faculty mentor, an HOD, the Registrar's office? The
  answer changes which module matters most.
- **Which one campus and one department is the pilot?** Three campuses at once is not a pilot.
- **What is the measure of success?** For example: share of classes with attendance recorded the same
  day; time from notice to 90% acknowledgement; shortage list produced without a spreadsheet.
- **Can you get an export from the ERP** (student list with programme, semester, section)? Without it,
  the roster import stays manual and every other module inherits that cost.

---

## 9. What is not public, and who to ask

| Needed | Why it matters | Likely owner |
|---|---|---|
| The Act, Statutes and Ordinances | Legal definition of officers, bodies, powers | Registrar |
| Academic ordinance: credits, grading scale, SGPA/CGPA, internal/external weightage, promotion, back papers | Any marks, eligibility or scholarship feature | Controller of Examinations / Dean Academics |
| Attendance rules as applied: condonation, medical leave, duty leave, per-subject vs aggregate | The core of the attendance module; the published rule says "no relaxation" but practice may differ | Dean Academics / HODs |
| Real unit hierarchy per campus, with HOD and class-coordinator names | Org tree and head-of scopes | Each campus Director's office |
| Section and batch naming, lab batches, electives | Roster and timetable | Departments |
| Staff designations and reporting lines, non-teaching offices | Staff positions and scopes | HR / Registrar |
| Fee heads, instalments, late fine | Only if any fee view is built | Finance Officer |
| Hostel, transport, medical procedures | Per-campus services | Chief Warden / Admin officer |
| Anti-ragging committee and squad, proctorial board, Dean Students' Welfare | Discipline and safety workflows | Registrar / DSW |
| ERP vendor, data model, export or API | Integration | IT cell |
| Email formats for students and staff, per campus | Sign-up rules already depend on these patterns | IT cell |
| Data-protection stance (DPDP Act 2023), consent for student data | Any real deployment | Registrar |

Do not put real student or staff data into NextWave before the last row is answered in writing.

---

## 10. Sources

Official (used for facts):
- [GEHU home](https://gehu.ac.in/) · [Dehradun](https://gehu.ac.in/dehradun/) · [Bhimtal](https://gehu.ac.in/bhimtal/) · [Haldwani](https://gehu.ac.in/haldwani/)
- [Statutory bodies](https://gehu.ac.in/dehradun/about-us/statutory-bodies/) · [Board of Governors](https://gehu.ac.in/dehradun/about-us/statutory-bodies/board-of-governors) · [Board of Management](https://gehu.ac.in/dehradun/about-us/statutory-bodies/board-of-management) · [Research and Consultancy Board](https://gehu.ac.in/dehradun/about-us/statutory-bodies/research-and-consultancy-board/)
- [Officers, Dehradun](https://gehu.ac.in/dehradun/about-us/officers-of-the-university/) · [Officers, Bhimtal](https://gehu.ac.in/bhimtal/about-us/officers-of-the-university/)
- [Academics, Dehradun](https://gehu.ac.in/dehradun/academics/) · [Academic calendar](https://gehu.ac.in/dehradun/academics/calendar/) · [Exam portal](https://gehu.ac.in/dehradun/exam-portal/)
- [Rules, Haldwani](https://gehu.ac.in/haldwani/rules/) · [Scholarships](https://gehu.ac.in/dehradun/scholarships/) · [Fee structures](https://gehu.ac.in/dehradun/academic-fee-structures/)
- [Student area, Bhimtal](https://gehu.ac.in/bhimtal/student-area/) · [University life, Bhimtal](https://gehu.ac.in/bhimtal/university-life/) · [Placements](https://gehu.ac.in/dehradun/placements/)
- [Anti-ragging, Bhimtal](https://gehu.ac.in/bhimtal/anti-ragging/) · [ICC, Dehradun](https://gehu.ac.in/dehradun/internal-complaint-committee/) · [Grievance](https://gehu.ac.in/dehradun/grievance-redressal-form/) · [IQAC](https://gehu.ac.in/dehradun/iqac)

Legal (located, could not be opened):
- [India Code: Graphic Era Hill University Act, 2011](https://www.indiacode.nic.in/handle/123456789/5021)
- [Uttarakhand High Court copy](https://highcourtofuttarakhand.gov.in/files/Graphic_Era_Hill_University__Act,_2011.pdf) (404 at time of reading)

Secondary (context only, not used for facts): [Wikipedia](https://en.wikipedia.org/wiki/Graphic_Era_Hill_University).

Pages linked but not read: hostel-fee pages, per-programme fee pages, the refund policy PDF, the
scholarship policy PDF, the academic calendar PDFs, NIRF, RTI, Finance, International, Research,
individual department pages, and the Institutional Development Plan PDF. Notice No. 35 is a scanned
image and could not be read as text.
