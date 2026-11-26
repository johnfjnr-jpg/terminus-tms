-- Rollback of 20261126000004_country_regions_iso_seed.sql (TIDY_1 migration D).
--
-- Generated with the migration from one list by scripts/tidy-1/gen-migration-d.mjs.
--
-- REMOVES ONLY WHAT D WROTE AND NOBODY HAS TOUCHED SINCE: a row still holding
-- exactly D's (country, region) pair AND no updated_by. An admin's change sets
-- updated_by (the update policy requires updated_by = auth.uid()), so a row an
-- admin changed is kept, and so is a row an admin added. C's two seed rows,
-- Iceland and Singapore, are not D's and are not listed.
--
-- Then D's own ledger row, as the other rollbacks in this directory do.

delete from public.country_regions
where updated_by is null
  and (country, region) in (
  ('Andorra', 'Europe & UK'),  -- AD
  ('United Arab Emirates', 'Middle East'),  -- AE
  ('Afghanistan', 'APAC'),  -- AF
  ('Antigua and Barbuda', 'Americas'),  -- AG
  ('Anguilla', 'Americas'),  -- AI
  ('Albania', 'Europe & UK'),  -- AL
  ('Armenia', 'Europe & UK'),  -- AM
  ('Angola', 'Africa'),  -- AO
  ('Antarctica', 'APAC'),  -- AQ
  ('Argentina', 'Americas'),  -- AR
  ('American Samoa', 'APAC'),  -- AS
  ('Austria', 'Europe & UK'),  -- AT
  ('Australia', 'APAC'),  -- AU
  ('Aruba', 'Americas'),  -- AW
  ('Åland Islands', 'Europe & UK'),  -- AX
  ('Azerbaijan', 'Europe & UK'),  -- AZ
  ('Bosnia and Herzegovina', 'Europe & UK'),  -- BA
  ('Barbados', 'Americas'),  -- BB
  ('Bangladesh', 'APAC'),  -- BD
  ('Belgium', 'Europe & UK'),  -- BE
  ('Burkina Faso', 'Africa'),  -- BF
  ('Bulgaria', 'Europe & UK'),  -- BG
  ('Bahrain', 'Middle East'),  -- BH
  ('Burundi', 'Africa'),  -- BI
  ('Benin', 'Africa'),  -- BJ
  ('Saint Barthélemy', 'Americas'),  -- BL
  ('Bermuda', 'Americas'),  -- BM
  ('Brunei', 'APAC'),  -- BN
  ('Bolivia', 'Americas'),  -- BO
  ('Caribbean Netherlands', 'Americas'),  -- BQ
  ('Brazil', 'Americas'),  -- BR
  ('Bahamas', 'Americas'),  -- BS
  ('Bhutan', 'APAC'),  -- BT
  ('Bouvet Island', 'Europe & UK'),  -- BV
  ('Botswana', 'Africa'),  -- BW
  ('Belarus', 'Europe & UK'),  -- BY
  ('Belize', 'Americas'),  -- BZ
  ('Canada', 'Americas'),  -- CA
  ('Cocos (Keeling) Islands', 'APAC'),  -- CC
  ('Democratic Republic of the Congo', 'Africa'),  -- CD
  ('Central African Republic', 'Africa'),  -- CF
  ('Republic of the Congo', 'Africa'),  -- CG
  ('Switzerland', 'Europe & UK'),  -- CH
  ('Côte d''Ivoire', 'Africa'),  -- CI
  ('Cook Islands', 'APAC'),  -- CK
  ('Chile', 'Americas'),  -- CL
  ('Cameroon', 'Africa'),  -- CM
  ('China', 'APAC'),  -- CN
  ('Colombia', 'Americas'),  -- CO
  ('Costa Rica', 'Americas'),  -- CR
  ('Cuba', 'Americas'),  -- CU
  ('Cabo Verde', 'Africa'),  -- CV
  ('Curaçao', 'Americas'),  -- CW
  ('Christmas Island', 'APAC'),  -- CX
  ('Cyprus', 'Europe & UK'),  -- CY
  ('Czechia', 'Europe & UK'),  -- CZ
  ('Germany', 'Europe & UK'),  -- DE
  ('Djibouti', 'Africa'),  -- DJ
  ('Denmark', 'Europe & UK'),  -- DK
  ('Dominica', 'Americas'),  -- DM
  ('Dominican Republic', 'Americas'),  -- DO
  ('Algeria', 'Middle East'),  -- DZ
  ('Ecuador', 'Americas'),  -- EC
  ('Estonia', 'Europe & UK'),  -- EE
  ('Egypt', 'Middle East'),  -- EG
  ('Western Sahara', 'Africa'),  -- EH
  ('Eritrea', 'Africa'),  -- ER
  ('Spain', 'Europe & UK'),  -- ES
  ('Ethiopia', 'Africa'),  -- ET
  ('Finland', 'Europe & UK'),  -- FI
  ('Fiji', 'APAC'),  -- FJ
  ('Falkland Islands', 'Americas'),  -- FK
  ('Micronesia', 'APAC'),  -- FM
  ('Faroe Islands', 'Europe & UK'),  -- FO
  ('France', 'Europe & UK'),  -- FR
  ('Gabon', 'Africa'),  -- GA
  ('United Kingdom', 'Europe & UK'),  -- GB
  ('Grenada', 'Americas'),  -- GD
  ('Georgia', 'Europe & UK'),  -- GE
  ('French Guiana', 'Americas'),  -- GF
  ('Guernsey', 'Europe & UK'),  -- GG
  ('Ghana', 'Africa'),  -- GH
  ('Gibraltar', 'Europe & UK'),  -- GI
  ('Greenland', 'Americas'),  -- GL
  ('Gambia', 'Africa'),  -- GM
  ('Guinea', 'Africa'),  -- GN
  ('Guadeloupe', 'Americas'),  -- GP
  ('Equatorial Guinea', 'Africa'),  -- GQ
  ('Greece', 'Europe & UK'),  -- GR
  ('South Georgia and the South Sandwich Islands', 'Americas'),  -- GS
  ('Guatemala', 'Americas'),  -- GT
  ('Guam', 'APAC'),  -- GU
  ('Guinea-Bissau', 'Africa'),  -- GW
  ('Guyana', 'Americas'),  -- GY
  ('Hong Kong', 'APAC'),  -- HK
  ('Heard Island and McDonald Islands', 'APAC'),  -- HM
  ('Honduras', 'Americas'),  -- HN
  ('Croatia', 'Europe & UK'),  -- HR
  ('Haiti', 'Americas'),  -- HT
  ('Hungary', 'Europe & UK'),  -- HU
  ('Indonesia', 'APAC'),  -- ID
  ('Ireland', 'Europe & UK'),  -- IE
  ('Israel', 'Middle East'),  -- IL
  ('Isle of Man', 'Europe & UK'),  -- IM
  ('India', 'APAC'),  -- IN
  ('British Indian Ocean Territory', 'APAC'),  -- IO
  ('Iraq', 'Middle East'),  -- IQ
  ('Iran', 'Middle East'),  -- IR
  ('Italy', 'Europe & UK'),  -- IT
  ('Jersey', 'Europe & UK'),  -- JE
  ('Jamaica', 'Americas'),  -- JM
  ('Jordan', 'Middle East'),  -- JO
  ('Japan', 'APAC'),  -- JP
  ('Kenya', 'Africa'),  -- KE
  ('Kyrgyzstan', 'Europe & UK'),  -- KG
  ('Cambodia', 'APAC'),  -- KH
  ('Kiribati', 'APAC'),  -- KI
  ('Comoros', 'Africa'),  -- KM
  ('Saint Kitts and Nevis', 'Americas'),  -- KN
  ('North Korea', 'APAC'),  -- KP
  ('South Korea', 'APAC'),  -- KR
  ('Kuwait', 'Middle East'),  -- KW
  ('Cayman Islands', 'Americas'),  -- KY
  ('Kazakhstan', 'Europe & UK'),  -- KZ
  ('Laos', 'APAC'),  -- LA
  ('Lebanon', 'Middle East'),  -- LB
  ('Saint Lucia', 'Americas'),  -- LC
  ('Liechtenstein', 'Europe & UK'),  -- LI
  ('Sri Lanka', 'APAC'),  -- LK
  ('Liberia', 'Africa'),  -- LR
  ('Lesotho', 'Africa'),  -- LS
  ('Lithuania', 'Europe & UK'),  -- LT
  ('Luxembourg', 'Europe & UK'),  -- LU
  ('Latvia', 'Europe & UK'),  -- LV
  ('Libya', 'Middle East'),  -- LY
  ('Morocco', 'Middle East'),  -- MA
  ('Monaco', 'Europe & UK'),  -- MC
  ('Moldova', 'Europe & UK'),  -- MD
  ('Montenegro', 'Europe & UK'),  -- ME
  ('Saint Martin', 'Americas'),  -- MF
  ('Madagascar', 'Africa'),  -- MG
  ('Marshall Islands', 'APAC'),  -- MH
  ('North Macedonia', 'Europe & UK'),  -- MK
  ('Mali', 'Africa'),  -- ML
  ('Myanmar', 'APAC'),  -- MM
  ('Mongolia', 'APAC'),  -- MN
  ('Macao', 'APAC'),  -- MO
  ('Northern Mariana Islands', 'APAC'),  -- MP
  ('Martinique', 'Americas'),  -- MQ
  ('Mauritania', 'Africa'),  -- MR
  ('Montserrat', 'Americas'),  -- MS
  ('Malta', 'Europe & UK'),  -- MT
  ('Mauritius', 'Africa'),  -- MU
  ('Maldives', 'APAC'),  -- MV
  ('Malawi', 'Africa'),  -- MW
  ('Mexico', 'Americas'),  -- MX
  ('Malaysia', 'APAC'),  -- MY
  ('Mozambique', 'Africa'),  -- MZ
  ('Namibia', 'Africa'),  -- NA
  ('New Caledonia', 'APAC'),  -- NC
  ('Niger', 'Africa'),  -- NE
  ('Norfolk Island', 'APAC'),  -- NF
  ('Nigeria', 'Africa'),  -- NG
  ('Nicaragua', 'Americas'),  -- NI
  ('Netherlands', 'Europe & UK'),  -- NL
  ('Norway', 'Europe & UK'),  -- NO
  ('Nepal', 'APAC'),  -- NP
  ('Nauru', 'APAC'),  -- NR
  ('Niue', 'APAC'),  -- NU
  ('New Zealand', 'APAC'),  -- NZ
  ('Oman', 'Middle East'),  -- OM
  ('Panama', 'Americas'),  -- PA
  ('Peru', 'Americas'),  -- PE
  ('French Polynesia', 'APAC'),  -- PF
  ('Papua New Guinea', 'APAC'),  -- PG
  ('Philippines', 'APAC'),  -- PH
  ('Pakistan', 'APAC'),  -- PK
  ('Poland', 'Europe & UK'),  -- PL
  ('Saint Pierre and Miquelon', 'Americas'),  -- PM
  ('Pitcairn Islands', 'APAC'),  -- PN
  ('Puerto Rico', 'Americas'),  -- PR
  ('Palestine', 'Middle East'),  -- PS
  ('Portugal', 'Europe & UK'),  -- PT
  ('Palau', 'APAC'),  -- PW
  ('Paraguay', 'Americas'),  -- PY
  ('Qatar', 'Middle East'),  -- QA
  ('Réunion', 'Africa'),  -- RE
  ('Romania', 'Europe & UK'),  -- RO
  ('Serbia', 'Europe & UK'),  -- RS
  ('Russia', 'Europe & UK'),  -- RU
  ('Rwanda', 'Africa'),  -- RW
  ('Saudi Arabia', 'Middle East'),  -- SA
  ('Solomon Islands', 'APAC'),  -- SB
  ('Seychelles', 'Africa'),  -- SC
  ('Sudan', 'Africa'),  -- SD
  ('Sweden', 'Europe & UK'),  -- SE
  ('Saint Helena, Ascension and Tristan da Cunha', 'Africa'),  -- SH
  ('Slovenia', 'Europe & UK'),  -- SI
  ('Svalbard and Jan Mayen', 'Europe & UK'),  -- SJ
  ('Slovakia', 'Europe & UK'),  -- SK
  ('Sierra Leone', 'Africa'),  -- SL
  ('San Marino', 'Europe & UK'),  -- SM
  ('Senegal', 'Africa'),  -- SN
  ('Somalia', 'Africa'),  -- SO
  ('Suriname', 'Americas'),  -- SR
  ('South Sudan', 'Africa'),  -- SS
  ('São Tomé and Príncipe', 'Africa'),  -- ST
  ('El Salvador', 'Americas'),  -- SV
  ('Sint Maarten', 'Americas'),  -- SX
  ('Syria', 'Middle East'),  -- SY
  ('Eswatini', 'Africa'),  -- SZ
  ('Turks and Caicos Islands', 'Americas'),  -- TC
  ('Chad', 'Africa'),  -- TD
  ('French Southern Territories', 'APAC'),  -- TF
  ('Togo', 'Africa'),  -- TG
  ('Thailand', 'APAC'),  -- TH
  ('Tajikistan', 'Europe & UK'),  -- TJ
  ('Tokelau', 'APAC'),  -- TK
  ('Timor-Leste', 'APAC'),  -- TL
  ('Turkmenistan', 'Europe & UK'),  -- TM
  ('Tunisia', 'Middle East'),  -- TN
  ('Tonga', 'APAC'),  -- TO
  ('Turkey', 'Europe & UK'),  -- TR
  ('Trinidad and Tobago', 'Americas'),  -- TT
  ('Tuvalu', 'APAC'),  -- TV
  ('Taiwan', 'APAC'),  -- TW
  ('Tanzania', 'Africa'),  -- TZ
  ('Ukraine', 'Europe & UK'),  -- UA
  ('Uganda', 'Africa'),  -- UG
  ('United States Minor Outlying Islands', 'APAC'),  -- UM
  ('United States', 'Americas'),  -- US
  ('Uruguay', 'Americas'),  -- UY
  ('Uzbekistan', 'Europe & UK'),  -- UZ
  ('Vatican City', 'Europe & UK'),  -- VA
  ('Saint Vincent and the Grenadines', 'Americas'),  -- VC
  ('Venezuela', 'Americas'),  -- VE
  ('British Virgin Islands', 'Americas'),  -- VG
  ('United States Virgin Islands', 'Americas'),  -- VI
  ('Vietnam', 'APAC'),  -- VN
  ('Vanuatu', 'APAC'),  -- VU
  ('Wallis and Futuna', 'APAC'),  -- WF
  ('Samoa', 'APAC'),  -- WS
  ('Yemen', 'Middle East'),  -- YE
  ('Mayotte', 'Africa'),  -- YT
  ('South Africa', 'Africa'),  -- ZA
  ('Zambia', 'Africa'),  -- ZM
  ('Zimbabwe', 'Africa')  -- ZW
  );

delete from supabase_migrations.schema_migrations where version = '20261126000004';

notify pgrst, 'reload schema';
