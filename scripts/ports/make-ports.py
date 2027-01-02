#!/usr/bin/env python3
"""
Makes public/data/ports-un-locode.tsv from the official UN/LOCODE list (UNECE), for SQL 4121.

  python3 -I scripts/ports/make-ports.py <code-list.csv> <out.tsv> <taken-names.txt>

code-list.csv   the UN/LOCODE list as one CSV (github.com/datasets/un-locode, made from unlocode.unece.org)
taken-names.txt "code<TAB>name" of the ports the two companies had before, so that no new port gets a name that is in use

One line per port, no heading, tabs between: code, name, country, other_names, main.
  A port is a place that UN/LOCODE marks with function 1 (port: sea, river and canal). Places marked for removal and the sixteen
  "RIS inland waterways" entries, which are not places, are left out.
  name         the name the trade uses, without accents, so that it is found as it is typed. Never the same as another port's.
  other_names  every other spelling, separated by " | ". The pickers search them.
  main         1 for the ports that are shown first.
"""
import csv, re, sys, unicodedata, collections

# what the trade calls a port, where UN/LOCODE has the local or an older name
TRADE = {
 'AEFJR': 'Fujairah', 'AEKHL': 'Khalifa Port', 'AEMZD': 'Mina Zayed', 'AEAMF': 'Mussafah', 'AERUW': 'Ruwais', 'AEMSA': 'Mina Saqr', 'AEKLF': 'Khor al Fakkan', 'AEMRP': 'Mina Rashid Port',
 'SADMM': 'Dammam', 'SAJBI': 'Jubail Industrial City', 'SAGIZ': 'Jizan', 'SARAZ': 'Ras Al Khair', 'SAYNB': 'Yanbu', 'SAEJH': 'Al Wajh', 'SAVLA': 'Umluj', 'SAJEC': 'Jazan Economic City',
 'BHKBS': 'Khalifa Bin Salman Port', 'BHAHD': 'Hidd', 'BHMIN': 'Mina Salman', 'QAHMD': 'Hamad Port', 'QAUMS': 'Mesaieed', 'KWMEA': 'Mina Al Ahmadi', 'KWMIB': 'Mina Abdullah', 'JOAQJ': 'Aqaba',
 'IRBKM': 'Bandar Khomeini', 'IRBKK': 'Bandar Emam Khomeyni', 'IRBIK': 'Bandar Imam Khomeini', 'IRBAZ': 'Bandar Anzali', 'IRZBR': 'Chabahar', 'IRKHK': 'Kharg Island', 'IRLIN': 'Bandar Lengeh', 'IRNSH': 'Nowshahr', 'IRBSR': 'Bandar Shahid Rajaee', 'IRSRP': 'Shahid Rajaee Port',
 'IQBSR': 'Basra', 'IQKAZ': 'Khor Al Zubair', 'IQUQR': 'Umm Qasr', 'IQBGW': 'Baghdad', 'OMSUL': 'Port Sultan', 'OMMUT': 'Mutrah', 'OMMFH': 'Mina Al Fahal', 'YESAL': 'Saleef', 'YESCT': 'Socotra',
 'EGALY': 'Alexandria', 'EGDAM': 'Damietta', 'EGEDK': 'El Dekheila', 'EGSOK': 'Sokhna', 'EGAIS': 'Ain Sokhna', 'EGSUZ': 'Suez', 'EGADA': 'Adabiya', 'EGSSH': 'Sharm El Sheikh', 'SDSWA': 'Suakin',
 'DZALG': 'Algiers', 'DZAAE': 'Annaba', 'DZBJA': 'Bejaia', 'DZSKI': 'Skikda', 'LYBEN': 'Benghazi', 'LYKHO': 'Khoms', 'MAAGA': 'Agadir', 'MAPTM': 'Tangier Med', 'MATNG': 'Tangier',
 'TRIZM': 'Izmir', 'TRAMR': 'Ambarli', 'TREYP': 'Evyap', 'TRHAY': 'Haydarpasa', 'TRBOT': 'Botas', 'TRKSP': 'Karasu Port', 'CYLMS': 'Limassol', 'SYALD': 'Al Ladhiqiyah', 'LBSUR': 'Tyre', 'LBSAY': 'Sidon',
 'GRPIR': 'Piraeus', 'GRSKG': 'Thessaloniki', 'GRHER': 'Heraklion', 'GRVOL': 'Volos', 'GRCFU': 'Corfu', 'GRGPA': 'Patras',
 'ITGOA': 'Genoa', 'ITVCE': 'Venice', 'ITLIV': 'Livorno', 'ITNAP': 'Naples', 'ITCVV': 'Civitavecchia', 'ITSIR': 'Siracusa',
 'PTLIS': 'Lisbon', 'PTLEI': 'Leixoes', 'PTOPO': 'Porto', 'PTSET': 'Setubal', 'PTFNC': 'Funchal', 'ESVLC': 'Valencia', 'ESCAD': 'Cadiz', 'ESSVQ': 'Seville', 'ESLCG': 'La Coruna', 'ESCAS': 'Castellon', 'ESAGP': 'Malaga', 'ESLEI': 'Almeria', 'ESALG': 'Algeciras',
 'BEANR': 'Antwerp', 'BEGNE': 'Ghent', 'BEOST': 'Ostend', 'BEBRU': 'Brussels', 'BEBGS': 'Bruges', 'NLVLI': 'Vlissingen', 'FRDKK': 'Dunkirk', 'FRFOS': 'Fos Sur Mer', 'FRLEH': 'Le Havre', 'DECGN': 'Cologne', 'DENUE': 'Nuremberg', 'DELBC': 'Lubeck', 'CHBSL': 'Basel',
 'DKCPH': 'Copenhagen', 'SEGOT': 'Gothenburg', 'SEMMA': 'Malmo', 'SEGVX': 'Gavle', 'SENRK': 'Norrkoping', 'SESOE': 'Sodertalje', 'SESTO': 'Stockholm', 'NOOSL': 'Oslo', 'ISREY': 'Reykjavik',
 'FIHEL': 'Helsinki', 'FIKOK': 'Kokkola', 'FITKU': 'Turku', 'FIRAU': 'Rauma', 'FIOUL': 'Oulu', 'FITOR': 'Tornio', 'FIKEM': 'Kemi', 'FIHMN': 'Hamina', 'FIHKO': 'Hanko', 'FIPOR': 'Pori', 'FIVAA': 'Vaasa', 'FIRAA': 'Raahe', 'FIUKI': 'Uusikaupunki', 'FINLI': 'Naantali', 'FIPRS': 'Pietarsaari', 'FIINK': 'Inkoo', 'FILOV': 'Loviisa', 'FIKAS': 'Kaskinen', 'FIPAR': 'Parainen', 'FIPRV': 'Porvoo', 'FIESP': 'Espoo', 'FITMP': 'Tampere', 'FIMHQ': 'Mariehamn', 'FILPP': 'Lappeenranta', 'FISVL': 'Savonlinna',
 'PLGDN': 'Gdansk', 'PLSZZ': 'Szczecin', 'PLSWI': 'Swinoujscie', 'LTKLJ': 'Klaipeda', 'EEMUG': 'Muuga', 'RULED': 'Saint Petersburg', 'RUNVS': 'Novorossiysk', 'RUULU': 'Ust-Luga', 'RUVYP': 'Vostochny', 'RUPKC': 'Petropavlovsk-Kamchatsky', 'RUMAG': 'Magadan', 'UAODS': 'Odesa', 'UAILK': 'Chornomorsk', 'UAYUZ': 'Pivdennyi', 'ROCND': 'Constanta', 'ALDRZ': 'Durres', 'HRPLE': 'Ploce', 'GEBUS': 'Batumi', 'GEPTI': 'Poti',
 'INNSA': 'Nhava Sheva', 'INBOM': 'Mumbai', 'INMAA': 'Chennai', 'INCCU': 'Kolkata', 'INCCJ': 'Kozhikode', 'INTRV': 'Thiruvananthapuram', 'INTUT': 'Tuticorin', 'INCOK': 'Cochin', 'INMRM': 'Mormugao', 'INIXE': 'Mangalore', 'INHZA': 'Hazira', 'INPRT': 'Paradip', 'INVTZ': 'Visakhapatnam', 'INPPV': 'Pipavav', 'INPAV': 'Pipavav Victor Port', 'INDRK': 'Dwarka Rupen', 'INDIG': 'Dighi', 'INCOO': 'Coondapur', 'INGAU': 'Gauhati', 'INDMQ': 'Dhamra', 'INPNY': 'Puducherry', 'INMDV': 'Mandvi', 'INMDK': 'Mul Dwarka', 'INVZJ': 'Vizhinjam', 'INIXY': 'Kandla',
 'PKBQM': 'Port Qasim', 'PKPCT': 'Pakistan International Container Terminal', 'PKQCT': 'Qasim International Container Terminal', 'BDCGP': 'Chittagong', 'BDPAY': 'Payra', 'MMAKY': 'Sittwe', 'MMMNU': 'Mawlamyine', 'MMSNW': 'Thandwe',
 'MYPKG': 'Port Klang', 'MYPEN': 'Penang', 'MYPGU': 'Pasir Gudang', 'MYKUA': 'Kuantan', 'MYBTU': 'Bintulu', 'MYKCH': 'Kuching', 'MYBKI': 'Kota Kinabalu', 'MYSBW': 'Sibu', 'MYSDK': 'Sandakan', 'MYTWU': 'Tawau', 'MYLDU': 'Lahad Datu', 'KHKOS': 'Sihanoukville', 'VNSGN': 'Ho Chi Minh City', 'VNHPH': 'Haiphong', 'VNUIH': 'Quy Nhon',
 'IDJKT': 'Jakarta', 'IDBLW': 'Belawan', 'IDPLM': 'Palembang', 'IDPNK': 'Pontianak', 'IDBTM': 'Batam', 'IDAMQ': 'Ambon', 'IDBIT': 'Bitung', 'IDKDI': 'Kendari', 'IDDJB': 'Jambi', 'IDDJJ': 'Jayapura', 'IDKOE': 'Kupang', 'IDSRI': 'Samarinda', 'IDTRK': 'Tarakan', 'IDTBR': 'Teluk Bayur', 'IDKTJ': 'Kuala Tanjung', 'IDPTL': 'Pantoloan',
 'PHCGY': 'Cagayan de Oro', 'PHDVO': 'Davao', 'PHILO': 'Iloilo', 'PHBCD': 'Bacolod', 'PHBTG': 'Batangas', 'TWKEL': 'Keelung', 'KRPUS': 'Busan', 'KRTSN': 'Daesan', 'JPHKT': 'Hakata', 'JPMOJ': 'Moji', 'JPNGO': 'Nagoya', 'JPNAH': 'Naha', 'JPFKY': 'Fukuyama', 'JPMII': 'Miike', 'JPKCZ': 'Kochi, Japan', 'JPKSM': 'Kashima',
 'CNTNJ': 'Tianjin', 'CNTXG': 'Xingang', 'CNSHK': 'Shekou', 'CNYTN': 'Yantian', 'CNNSA': 'Nansha', 'CNCGS': 'Changshu', 'CNTAC': 'Taicang', 'CNJIA': 'Jiangyin', 'CNJNZ': 'Jinzhou', 'CNZNG': 'Zhanjiang', 'CNYPG': 'Yangpu', 'CNZPU': 'Zhapu', 'CNHMN': 'Humen', 'CNDCB': 'Da Chan Bay', 'CNYIK': 'Yingkou', 'CNXAM': 'Xiamen',
 'AUFRE': 'Fremantle', 'NZLYT': 'Lyttelton', 'CAHAL': 'Halifax', 'CAMTR': 'Montreal', 'CASJB': 'Saint John', 'USNYC': 'New York', 'USMSY': 'New Orleans', 'CUHAV': 'Havana',
 'PAONX': 'Colon', 'PACTB': 'Cristobal', 'PAMIT': 'Manzanillo, Panama', 'CRLIO': 'Puerto Limon', 'CRMOB': 'Moin', 'HNPCR': 'Puerto Cortes', 'GTSTC': 'Santo Tomas de Castilla', 'DOCAU': 'Caucedo', 'DOHAI': 'Rio Haina', 'KYGEC': 'Georgetown, Grand Cayman', 'KNBAS': 'Basseterre', 'VICHA': 'Charlotte Amalie', 'VICTD': 'Christiansted', 'VGRAD': 'Road Town', 'BSFPO': 'Freeport, Grand Bahama', 'USFPO': 'Freeport, TX',
 'BRSSZ': 'Santos', 'BRPNG': 'Paranagua', 'BRITJ': 'Itajai', 'BRIOA': 'Itapoa', 'BRSFS': 'Sao Francisco do Sul', 'BRSPB': 'Itaguai', 'BRPEC': 'Pecem', 'BRSUA': 'Suape', 'BRVDC': 'Vila do Conde', 'BRVIX': 'Vitoria', 'PYASU': 'Asuncion', 'MXLZC': 'Lazaro Cardenas', 'MXZLO': 'Manzanillo, Mexico', 'PECLL': 'Callao',
 'ZACPT': 'Cape Town', 'ZAPLZ': 'Port Elizabeth', 'NGAPP': 'Apapa', 'NGLKK': 'Lekki', 'NGTIN': 'Tincan Island', 'TGLFW': 'Lome', 'CISPY': 'San Pedro', 'MGTMM': 'Tamatave', 'MGDIE': 'Antsiranana', 'STTMS': 'Sao Tome', 'GPPTP': 'Pointe a Pitre', 'GFDDC': 'Degrad des Cannes', 'TOTBU': "Nukualofa", 'NCNOU': 'Noumea', 'PFPPT': 'Papeete', 'SBHIR': 'Honiara', 'SBNOR': 'Noro', 'AOMSZ': 'Namibe', 'CDMAT': 'Matadi', 'NALUD': 'Luderitz', 'BLSBH': 'Saint Barthelemy',
}
# other spellings that staff, lines and agents use and UN/LOCODE does not have
ALSO = {
 'AEKLF': ['Khorfakkan', 'Khor Fakkan'], 'AEKHL': ['Abu Dhabi Khalifa'], 'SADMM': ['King Abdul Aziz Port'], 'SAJED': ['Jeddah Islamic Port', 'Jiddah'], 'QAHMD': ['Hamad', 'Doha Hamad'], 'IQUQR': ['Um Qasr'], 'IRBND': ['Bandarabbas'], 'IRZBR': ['Chah Bahar'], 'IRBUZ': ['Bushire'], 'JOAQJ': ['Al Aqabah'], 'EGSOK': ['Ain Sukhna', 'Sukhna'], 'EGALY': ['El Iskandariya'],
 'TRMER': ['Icel'], 'TRIZT': ['Kocaeli'], 'TRALI': ['Nemrut'], 'TRISK': ['Limak Iskenderun'], 'SYLTK': ['Lattakia'], 'LKCMB': ['Kolombo'],
 'INNSA': ['JNPT', 'JNPA', 'Jawaharlal Nehru', 'Navi Mumbai'], 'INBOM': ['Bombay'], 'INMAA': ['Madras'], 'INCCU': ['Calcutta'], 'INCOK': ['Kochi'], 'INTUT': ['Thoothukudi', 'V O Chidambaranar'], 'INMRM': ['Goa', 'Marmagao', 'Marmugao', 'Marmagoa'], 'INIXE': ['Mangaluru', 'New Mangalore'], 'INENR': ['Kamarajar Port'], 'INPPV': ['APM Terminals Pipavav'], 'INVTZ': ['Vizag'], 'INMUN': ['Mundra Port SEZ', 'Adani Mundra'], 'INIXY': ['Deendayal', 'Gandhidham'], 'INVZJ': ['Vazhinjam', 'Trivandrum Port'], 'INPNY': ['Pondicherry'],
 'PKKHI': ['Karachi Port'], 'PKBQM': ['Bin Qasim', 'Muhammad Bin Qasim'], 'BDCGP': ['Chattogram'], 'MMRGN': ['Rangoon'], 'MYPKG': ['Port Kelang', 'Portklang', 'Klang', 'Pelabuhan Klang'], 'MYTPP': ['PTP'], 'MYPEN': ['Pulau Pinang', 'George Town'], 'IDJKT': ['Tanjung Priok'], 'IDSUB': ['Tanjung Perak'], 'IDMAK': ['Ujung Pandang'], 'VNSGN': ['Saigon', 'Cat Lai'], 'KHKOS': ['Kompong Som'], 'KRPUS': ['Pusan'], 'KRINC': ['Inchon'], 'TWKHH': ['Kaoshiung'], 'CNTNJ': ['Tianjin Xingang', 'Tientsin'], 'CNQIN': ['Tsingtao'], 'CNNBO': ['Ningpo', 'Ningbo Zhoushan'], 'CNXAM': ['Amoy'], 'CNFZH': ['Foochow'], 'CNDAL': ['Dalian Dayaowan'],
 'GRPIR': ['Pireas'], 'ITLIV': ['Leghorn'], 'ITVCE': ['Venedik'], 'ITGOA': ['Cenova'], 'ITSPE': ['Laspezia', 'Spezia'], 'ESALG': ['Algeciraz'], 'DKAAR': ['Arhus'], 'RULED': ['St Petersburg', 'Leningrad'], 'UAODS': ['Odessa'], 'UAILK': ['Ilyichevsk', 'Illichivsk'], 'UAYUZ': ['Yuzhny', 'Yuzhnyy'], 'ROCND': ['Konstanza'], 'NLVLI': ['Flushing'],
 'SOMGQ': ['Mogadiscio'], 'SOKMU': ['Kismayo'], 'MGTMM': ['Toamasina'], 'ZAPLZ': ['Gqeberha'], 'ZAZBA': ['Ngqura', 'Port of Ngqura'], 'KEMBA': ['Kilindini Harbour'], 'DJJIB': ['Jibuti'], 'NGLKK': ['Lekki Deep Sea Port'], 'NGAPP': ['Lagos Apapa'], 'NGTIN': ['Lagos Tincan', 'Tin Can Island'], 'TZDAR': ['Daressalaam'], 'RELPT': ['Port Reunion', 'Pointe des Galets'],
 'USNYC': ['New York New Jersey', 'Newark'], 'CASJB': ['St John'], 'CRLIO': ['Limon'], 'PAMIT': ['MIT Panama'], 'JMKIN': ['Kingston Jamaica'],
}
# shown first even though Kinetic's list did not have them
MAIN = {'IRBND', 'IRBUZ', 'IRBIK', 'IRKHO', 'IRZBR', 'INBOM', 'INVZJ', 'INDMQ', 'INDAH', 'INJGD', 'INPAV', 'BHKBS', 'IQBSR', 'IQKAZ', 'SAYNB', 'SAGIZ', 'AEMZD', 'AEPRA', 'AEMSA', 'AEHZP', 'OMMCT', 'PKGWD', 'BDPAY', 'MMTLA',
        'TRAMR', 'TREYP', 'TRGEB', 'TRDIL', 'TRDRC', 'TRHAY', 'TRYAR', 'TRKMX', 'TRMPT', 'TRMAD', 'TRKFZ', 'TRNEM', 'TRBOT', 'TRTUZ', 'TRHOP', 'TRRIZ', 'TRORD', 'TRUNY', 'TRZON', 'TRBXN', 'TRKUS', 'TRYPO',
        'LBSEL', 'ILHBT', 'EGPSE', 'EGEDK', 'EGSUZ', 'EGADA', 'GRSKG', 'GRGPA', 'ITAOI', 'ITBDS', 'ITMSN', 'ITSIR', 'NLTNZ', 'BEGNE', 'BEOST', 'FRBOD', 'FRNTE', 'FRURO', 'FRSET', 'DEEME', 'DEBRE', 'DEKEL', 'GBBRS', 'EETLL', 'FIHMN', 'FIHKO', 'FIPOR', 'PLSWI', 'UANLV', 'CNTXG', 'CNZOS', 'TZMYW', 'KEKIL', 'DJDCT', 'SDSWA', 'USEWR', 'USHOU', 'USGLS', 'USPAS', 'USBPT', 'USCRP', 'MACAS', 'MATNG'}
COUNTRY = {
 'AD': 'Andorra', 'AE': 'United Arab Emirates (the)', 'AF': 'Afghanistan', 'AI': 'Anguilla', 'AM': 'Armenia', 'AQ': 'Antarctica', 'AT': 'Austria', 'AX': 'Åland Islands', 'AZ': 'Azerbaijan', 'BA': 'Bosnia and Herzegovina', 'BF': 'Burkina Faso', 'BI': 'Burundi',
 'BM': 'Bermuda', 'BO': 'Bolivia, Plurinational State of', 'BQ': 'Bonaire, Sint Eustatius and Saba', 'BW': 'Botswana', 'BY': 'Belarus', 'CC': 'Cocos (Keeling) Islands', 'CF': 'Central African Republic', 'CH': 'Switzerland', 'CK': 'Cook Islands', 'CX': 'Christmas Island', 'CZ': 'Czechia',
 'EH': 'Western Sahara', 'ER': 'Eritrea', 'FK': 'Falkland Islands (Malvinas)', 'FM': 'Micronesia, Federated States of', 'GG': 'Guernsey', 'GL': 'Greenland', 'GS': 'South Georgia and the South Sandwich Islands', 'HM': 'Heard Island and McDonald Islands', 'HU': 'Hungary', 'IM': 'Isle of Man', 'IR': 'Iran, Islamic Republic of',
 'JE': 'Jersey', 'KI': 'Kiribati', 'KP': "Korea, Democratic People's Republic of", 'KZ': 'Kazakhstan', 'LU': 'Luxembourg', 'MC': 'Monaco', 'MD': 'Moldova, Republic of', 'MF': 'Saint Martin (French Part)', 'MH': 'Marshall Islands', 'MK': 'North Macedonia', 'MO': 'Macao', 'MS': 'Montserrat', 'MW': 'Malawi',
 'NP': 'Nepal', 'NR': 'Nauru', 'NU': 'Niue', 'PM': 'Saint Pierre and Miquelon', 'PN': 'Pitcairn', 'RS': 'Serbia', 'RW': 'Rwanda', 'SH': 'Saint Helena, Ascension and Tristan da Cunha', 'SJ': 'Svalbard and Jan Mayen', 'SK': 'Slovakia', 'SM': 'San Marino', 'SZ': 'Eswatini', 'TC': 'Turks and Caicos Islands',
 'TF': 'French Southern Territories', 'TK': 'Tokelau', 'TM': 'Turkmenistan', 'TV': 'Tuvalu', 'UG': 'Uganda', 'UM': 'United States Minor Outlying Islands', 'UZ': 'Uzbekistan', 'WF': 'Wallis and Futuna', 'XZ': 'International waters', 'ZM': 'Zambia', 'ZW': 'Zimbabwe',
}
# the country as it is added to a name that two countries share
SHORT = {'AE': 'UAE', 'US': 'USA', 'GB': 'UK', 'KR': 'South Korea', 'KP': 'North Korea', 'VN': 'Vietnam', 'RU': 'Russia', 'TR': 'Turkey', 'IR': 'Iran', 'TW': 'Taiwan', 'TZ': 'Tanzania', 'VE': 'Venezuela', 'BO': 'Bolivia', 'PH': 'Philippines', 'CD': 'DR Congo', 'SY': 'Syria', 'VG': 'British Virgin Islands', 'VI': 'US Virgin Islands', 'FM': 'Micronesia', 'FK': 'Falkland Islands', 'SX': 'Sint Maarten', 'MP': 'Northern Mariana Islands', 'BQ': 'Bonaire', 'MD': 'Moldova', 'MF': 'Saint Martin', 'SD': 'Sudan', 'SH': 'Saint Helena'}
LETTER = {'Ø': 'O', 'ø': 'o', 'Ł': 'L', 'ł': 'l', 'Đ': 'D', 'đ': 'd', 'ß': 'ss', 'Æ': 'Ae', 'æ': 'ae', 'Œ': 'Oe', 'œ': 'oe', 'Þ': 'Th', 'þ': 'th', 'Ð': 'D', 'ð': 'd', 'ı': 'i', 'ħ': 'h', 'Ħ': 'H', '’': "'", '‘': "'", '`': "'", '´': "'", 'ʻ': "'", 'ə': 'a', 'Ə': 'A'}

def plain(s):
    s = ''.join(LETTER.get(c, c) for c in s)
    s = ''.join(c for c in unicodedata.normalize('NFKD', s) if not unicodedata.combining(c))
    return re.sub(r'\s+', ' ', s).strip()
def key(s):
    """Two names with the same key are the same to the BL number, the local charges and the pickers."""
    s = re.sub(r'[^a-z0-9]+', ' ', plain(s).lower()).strip()
    return re.sub(r' port$', '', s)
def parts(n):
    """'Mumbai (ex Bombay)' -> Mumbai, Bombay. 'Ajka = Ajka' -> both."""
    out = []
    for p in re.split(r'\s=\s', n):
        inside = [re.sub(r'^(ex|formerly)\s+', '', x).strip() for x in re.findall(r'\(([^)]*)(?:\)|$)', p)]
        out += [re.sub(r'\s+(?=/)', '', re.sub(r'\([^)]*(?:\)|$)', ' ', p)).replace('  ', ' ').strip(' /,'), *inside]
    return [x for x in out if x]

def main(src, out, taken_file):
    rows = collections.OrderedDict()
    for x in csv.DictReader(open(src, encoding='utf-8-sig')):
        if x['Function'].startswith('1') and x['Change'] != 'X' and x['Location'] and not re.match(r'RIS ', x['Name']):
            rows.setdefault(x['Country'] + x['Location'], []).append(x)
    had = {}
    for l in open(taken_file, encoding='utf-8'):
        c, t, n = l.rstrip('\n').partition('\t')
        if n: had.setdefault(c, []).append(n)
    country = dict(l.split('\t') for l in open(taken_file + '.countries', encoding='utf-8').read().splitlines())
    country = {**COUNTRY, **country}
    bad = [c for d in (TRADE, ALSO, {c: 1 for c in MAIN}) for c in d if c not in rows]
    if bad: print('not a port in the list:', sorted(set(bad)), file=sys.stderr)
    main_codes = {c for c in rows if c in had or c in MAIN}
    base, others = {}, {}
    for c, v in rows.items():
        names = [p for x in v for p in parts(x['Name'])]
        base[c] = TRADE.get(c) or plain(names[0])
        others[c] = [*had.get(c, []), *[x['Name'] for x in v], *names, *ALSO.get(c, [])]
    # names that are spoken for: every port that was there, every main port, and the other spellings of those
    taken = collections.defaultdict(set)
    for c, ns in had.items():
        for n in ns:
            for p in [n, *parts(n)]: taken[key(p)].add(c)
    for c in main_codes:
        for n in [base[c], *others[c]]: taken[key(n)].add(c)
    same = collections.defaultdict(list)
    for c in rows: same[key(base[c])].append(c)
    name = {}
    def put(c, n):
        name[c] = n; taken[key(n)].add(c)
    for c in rows:
        if c in main_codes and len([d for d in same[key(base[c])] if d in main_codes]) == 1: put(c, base[c])
    state = {'US', 'CA', 'AU'}
    for c in rows:
        if c in name: continue
        k = key(base[c])
        if len(same[k]) == 1 and not (taken[k] - {c}): put(c, base[c]); continue
        cc, sub = c[:2], rows[c][0]['Subdivision']
        where = sub if cc in state and sub else SHORT.get(cc) or re.sub(r'( \(.*|,.*)$', '', plain(country[cc]))
        tries = [f'{base[c]}, {where}', f'{base[c]}, {c}']
        peers = [d for d in same[k] if d != c and d not in name and d[:2] == cc and (rows[d][0]['Subdivision'] == sub or cc not in state)]
        n = tries[1] if peers else tries[0]
        # never 'Port Klang, Malaysia' for a second Port Klang: that is how people write the big one
        big = [d for d in taken[k] if d in main_codes and d[:2] == cc and (cc not in state or rows[d][0]['Subdivision'] == sub)]
        if big or taken[key(n)] - {c}: n = tries[1]
        if taken[key(n)] - {c}: raise SystemExit('name in use: ' + n)
        put(c, n)
    f = open(out, 'w', encoding='utf-8', newline='\n')
    for c in sorted(rows):
        seen, oth = {name[c].lower()}, []
        for n in [*others[c], base[c]]:
            for s in (n, plain(n)):
                s = s.replace('|', ' ').strip()
                if s and s.lower() not in seen: seen.add(s.lower()); oth.append(s)
        f.write('\t'.join([c, name[c], country[c[:2]], ' | '.join(oth), '1' if c in main_codes else '0']) + '\n')
    print(len(rows), 'ports,', len(main_codes), 'main,', len({c[:2] for c in rows}), 'countries')
main(*sys.argv[1:4])
