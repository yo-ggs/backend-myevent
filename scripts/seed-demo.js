// Remplit la base avec des données de démo (projet de formation).
//   node scripts/seed-demo.js          → supprime l'ancienne démo puis crée 100 users, 400 events,
//                                         participations, posts, sondages et messages de chat
//   node scripts/seed-demo.js --clean  → supprime seulement la démo
// Les faux comptes ont un email en @demo.myevent (mot de passe : Demo1234!).
// Les comptes existants sont gardés et invités à 20-35 faux events.
// Chaque event suit un thème (anniversaire, mariage, rando...) : titre, lieu, heure, nombre
// d'invités, photos, posts, sondages et chat vont ensemble. Le chat suit la chronologie :
// organisation avant, « j'arrive » le jour J, remerciements et photos après.
// Images : URLs Pexels / randomuser avec un faux publicId « demo/... » :
// aucun envoi sur Cloudinary, et un destroy() sur ces ids ne supprime rien.
require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const uid2 = require('uid2');
require('../models/connection');
const User = require('../models/users');
const Event = require('../models/events');
const Participant = require('../models/participants');
const Publication = require('../models/publications');
const Message = require('../models/messages');

const DEMO_DOMAIN = '@demo.myevent';
const NB_USERS = 100;
const NB_EVENTS = 400;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// ---------- Petits outils de hasard ----------
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (list) => list[rand(0, list.length - 1)];
const chance = (percent) => Math.random() * 100 < percent;
const shuffle = (list) => [...list].sort(() => Math.random() - 0.5);
const pickMany = (list, n) => shuffle(list).slice(0, n);
const between = (start, end) => new Date(start.getTime() + Math.random() * (end - start));
const slug = (text) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);
// Pas de message en pleine nuit : une date avant 8h est décalée en journée (si ça reste avant end)
const awake = (date, end) => {
  if (date.getHours() >= 8) return date;
  const moved = new Date(date);
  moved.setHours(rand(8, 22));
  return moved < end ? moved : date;
};
// Seuls les faux comptes écrivent, likent et votent. Une phrase d'invité (« Merci pour
// l'invitation », « J'arrive dans 10 min », ou qui parle de {name}) n'est jamais écrite
// par l'organisateur lui-même.
const authorFor = (text, people, organiser, guestOnly = false) => {
  const others = people.filter((id) => !id.equals(organiser));
  return pick((guestOnly || text.includes('{name}')) && others.length ? others : people);
};

// ---------- Personnes et villes ----------
const WOMEN = [
  'Camille',
  'Léa',
  'Chloé',
  'Manon',
  'Inès',
  'Jade',
  'Louise',
  'Emma',
  'Sarah',
  'Zoé',
  'Lina',
  'Alice',
  'Juliette',
  'Clara',
  'Margaux',
  'Anaïs',
  'Mathilde',
  'Lucie',
  'Pauline',
  'Romane',
  'Nina',
  'Eva',
  'Agathe',
  'Salomé',
  'Yasmine',
];
const MEN = [
  'Lucas',
  'Hugo',
  'Louis',
  'Nathan',
  'Théo',
  'Arthur',
  'Jules',
  'Adam',
  'Raphaël',
  'Tom',
  'Paul',
  'Mehdi',
  'Maxime',
  'Antoine',
  'Victor',
  'Sacha',
  'Noah',
  'Gabriel',
  'Enzo',
  'Bastien',
  'Karim',
  'Quentin',
  'Romain',
  'Baptiste',
  'Thomas',
];
const LASTNAMES = [
  'Martin',
  'Bernard',
  'Dubois',
  'Thomas',
  'Robert',
  'Richard',
  'Petit',
  'Durand',
  'Leroy',
  'Moreau',
  'Simon',
  'Laurent',
  'Lefebvre',
  'Michel',
  'Garcia',
  'David',
  'Bertrand',
  'Roux',
  'Vincent',
  'Fournier',
  'Morel',
  'Girard',
  'André',
  'Mercier',
  'Dupont',
  'Lambert',
  'Bonnet',
  'François',
  'Martinez',
  'Benali',
  'Nguyen',
  'Diallo',
  'Rousseau',
  'Blanc',
  'Guerin',
  'Muller',
  'Henry',
  'Roussel',
  'Perrin',
  'Faure',
];

// Adresses réelles ; un event « en ville » a lieu dans la ville de son organisateur (+ ~1 km de décalage)
const SPOTS = [
  { city: 'Paris', postalCode: '75011', address: '12 Rue Oberkampf', lng: 2.3707, lat: 48.8651 },
  { city: 'Paris', postalCode: '75018', address: '5 Rue des Abbesses', lng: 2.3387, lat: 48.8846 },
  { city: 'Paris', postalCode: '75010', address: '40 Quai de Valmy', lng: 2.3655, lat: 48.8712 },
  {
    city: 'Lyon',
    postalCode: '69002',
    address: '20 Quai Saint-Antoine',
    lng: 4.8306,
    lat: 45.7628,
  },
  { city: 'Lyon', postalCode: '69001', address: '3 Place des Terreaux', lng: 4.8338, lat: 45.7675 },
  { city: 'Marseille', postalCode: '13001', address: '1 Quai du Port', lng: 5.3698, lat: 43.2965 },
  {
    city: 'Marseille',
    postalCode: '13007',
    address: '2 Corniche Kennedy',
    lng: 5.3622,
    lat: 43.2869,
  },
  {
    city: 'Bordeaux',
    postalCode: '33000',
    address: '10 Place de la Bourse',
    lng: -0.5698,
    lat: 44.8412,
  },
  { city: 'Lille', postalCode: '59000', address: '8 Rue de la Monnaie', lng: 3.0635, lat: 50.6405 },
  {
    city: 'Nantes',
    postalCode: '44000',
    address: '4 Place du Bouffay',
    lng: -1.5536,
    lat: 47.2149,
  },
  {
    city: 'Toulouse',
    postalCode: '31000',
    address: '2 Place du Capitole',
    lng: 1.4437,
    lat: 43.6045,
  },
  { city: 'Nice', postalCode: '06300', address: '15 Cours Saleya', lng: 7.2753, lat: 43.6956 },
  { city: 'Strasbourg', postalCode: '67000', address: '3 Place Kléber', lng: 7.7455, lat: 48.5839 },
  {
    city: 'Montpellier',
    postalCode: '34000',
    address: '1 Place de la Comédie',
    lng: 3.8797,
    lat: 43.6086,
  },
  {
    city: 'Rennes',
    postalCode: '35000',
    address: '6 Place Sainte-Anne',
    lng: -1.6797,
    lat: 48.1147,
  },
];
const CITY_NAMES = [...new Set(SPOTS.map((spot) => spot.city))];

// ---------- Thèmes ----------
// type : un des 5 types de l'app ('autre' + customType sinon)
// where : city (adresse sur la carte), home (« Chez Camille »), cityOrHome, outdoor (places), online
// Titres ≤ 32 caractères (TITLE_MAX). {name} = prénom de l'organisateur, {partner}, {age}.
const THEMES = [
  {
    type: 'anniv',
    weight: 70,
    hours: [19, 21],
    guests: [10, 30],
    privatePct: 70,
    where: 'cityOrHome',
    pot: true,
    titles: [
      'Les {age} ans de {name}',
      'Soirée anniv de {name}',
      'Anniversaire de {name} 🎂',
      '{name} fête ses {age} ans',
      '{name} a {age} ans !',
    ],
    descriptions: [
      'On fête les {age} ans de {name} comme il se doit ! Apportez votre bonne humeur, le gâteau est prévu.',
      'Rendez-vous à partir de 20h, le gâteau des {age} ans est prévu vers 22h 🎂',
      'Soirée déguisée sur le thème des années 2000 pour les {age} ans de {name}. Tenue obligatoire !',
    ],
    photos: [
      33038788, 32333375, 33038819, 33038820, 27176823, 33038795, 9543873, 5805083, 5805084,
      7254232,
    ],
    posts: [
      'On fait une cagnotte commune pour le cadeau de {name} 🎁',
      'Qui s’occupe des bougies ? 🕯️',
      'Je ramène un gâteau au chocolat 🍫',
      'Pensez à signer la carte pour {name} ✍️',
      'Je m’occupe de la playlist 🎶',
    ],
    polls: [
      {
        question: 'On offre quoi à {name} ?',
        options: ['Un week-end', 'Une expérience', 'Un bon cadeau'],
      },
      { question: 'Thème de la soirée ?', options: ['Années 80', 'Tout en blanc', 'Pas de thème'] },
    ],
    chat: [
      'Quelqu’un a une idée de cadeau pour {name} ?',
      'J’ai participé à la cagnotte 👍',
      'On arrive à quelle heure pour le gâteau ?',
      'Il faut des ballons ?',
      'Je ramène les bougies',
    ],
  },
  {
    type: 'mariage',
    weight: 25,
    hours: [14, 16],
    guests: [25, 60],
    privatePct: 90,
    where: 'city',
    pot: true,
    titles: [
      'Mariage de {name} & {partner}',
      '{name} & {partner} se marient',
      'Le grand jour de {name} 💍',
      'Mariage de {name}',
    ],
    descriptions: [
      'Cérémonie à la mairie, vin d’honneur puis dîner et soirée dansante. On a hâte de partager ce moment avec vous ❤️',
      'Merci de confirmer votre présence avant la fin du mois. Dress code : chic champêtre.',
      'Une liste de mariage est disponible dans le fil. Venez comme vous êtes, mais venez !',
    ],
    photos: [
      35495418, 35546897, 15530616, 27333350, 16335268, 36723523, 6387704, 34458014, 13434437,
      35985242,
    ],
    posts: [
      'La liste de mariage est en ligne 💝',
      'Pensez à répondre avant la fin du mois pour le traiteur !',
      'Hâte de vous voir tous réunis ❤️',
      'Des hôtels sont réservés à côté de la salle, demandez-nous',
    ],
    polls: [
      { question: 'Menu : viande ou poisson ?', options: ['Viande', 'Poisson', 'Végétarien'] },
      { question: 'Vous venez au brunch du lendemain ?', options: ['Oui', 'Non', 'Peut-être'] },
    ],
    chat: [
      'Quel est le dress code exactement ?',
      'On peut venir avec les enfants ?',
      'Il y a un parking près de la mairie ?',
      'Trop hâte de voir {name} en tenue 😍',
      'J’ai réservé l’hôtel 👍',
    ],
  },
  {
    type: 'apero',
    weight: 60,
    hours: [18, 19],
    guests: [5, 20],
    privatePct: 50,
    where: 'cityOrHome',
    titles: [
      'Apéro chez {name}',
      'Afterwork du jeudi',
      'Apéro en terrasse',
      'Pétanque & rosé',
      'Apéro de rentrée',
      'Apéro rooftop 🌇',
    ],
    descriptions: [
      'Chacun ramène quelque chose à boire ou à grignoter.',
      'Petit apéro tranquille pour se retrouver après le boulot.',
      'Rendez-vous à partir de 18h30, on bouge si la météo ne suit pas.',
    ],
    photos: [
      5935229, 5935230, 6210604, 5935186, 7502621, 36729887, 1269035, 12645171, 5935189, 27176564,
      27175849,
    ],
    posts: [
      'Qui ramène les glaçons ? 🧊',
      'Je m’occupe du fromage 🧀',
      'Il fera beau d’après la météo ☀️',
      'On peut venir accompagné ?',
    ],
    polls: [
      { question: 'Vin ou bière ?', options: ['Vin 🍷', 'Bière 🍺', 'Les deux'] },
      {
        question: 'On mange quoi ?',
        options: ['Pizzas 🍕', 'Planche apéro', 'Chacun ramène un plat'],
      },
    ],
    chat: [
      'Je ramène des chips',
      'Il reste de la place en terrasse ?',
      'Vous voulez des bières ou du vin ?',
      'Les deux !!',
      'Je finis le boulot à 18h, j’arrive après',
    ],
  },
  {
    type: 'autre',
    customType: 'Soirée jeux',
    weight: 30,
    hours: [19, 20],
    guests: [3, 8],
    privatePct: 80,
    where: 'home',
    titles: [
      'Soirée jeux chez {name}',
      'Soirée jeux de société 🎲',
      'Tournoi de Uno',
      'Soirée Codenames',
    ],
    descriptions: [
      'Ramenez vos jeux préférés, on s’occupe des snacks.',
      'Petit comité, gros fous rires garantis 🎲',
      'Débutants bienvenus, on explique les règles !',
    ],
    photos: [8111352, 8111359, 8111367, 9068977, 8111365, 8762824],
    posts: [
      'Je ramène Dixit et Codenames 🎲',
      'Quelqu’un a Catan ?',
      'Les perdants font la vaisselle 😄',
    ],
    polls: [
      { question: 'On commence par quoi ?', options: ['Codenames', 'Uno', 'Catan', 'Dixit'] },
    ],
    chat: [
      'Je ramène le Uno',
      'Qui connaît les règles de Catan ?',
      'Je commande des pizzas pour tout le monde ?',
      'Revanche la semaine prochaine 😤',
    ],
  },
  {
    type: 'concert',
    weight: 40,
    hours: [20, 21],
    guests: [10, 40],
    privatePct: 15,
    where: 'city',
    titles: [
      'Concert au parc',
      'Live du vendredi soir',
      'Festival entre potes',
      'Concert rock en plein air',
      'Jam session chez {name}',
    ],
    descriptions: [
      'Ouverture des portes à 20h, premier groupe à 21h.',
      'On prend les places ensemble pour avoir un tarif de groupe 🎟️',
      'Rendez-vous devant l’entrée, on rentre tous ensemble.',
    ],
    photos: [154147, 13230484, 1105666, 36257830, 1047442, 30433578, 518389],
    posts: [
      'Les billets sont en vente, ne traînez pas 🎟️',
      'La setlist de ce soir a fuité 👀',
      'Bouchons d’oreilles recommandés 😉',
    ],
    polls: [
      {
        question: 'On mange avant le concert ?',
        options: ['Oui, burgers', 'Non, sur place', 'Je viens après'],
      },
    ],
    chat: [
      'Vous avez pris vos billets ?',
      'Il reste des places ?',
      'On se retrouve où avant ?',
      'Le groupe passe à quelle heure ?',
    ],
  },
  {
    type: 'concert',
    weight: 30,
    hours: [22, 23],
    guests: [15, 50],
    privatePct: 15,
    where: 'city',
    titles: [
      'Soirée électro',
      'Nuit techno 🎧',
      'DJ set au club',
      'Before + club',
      'Soirée house music',
    ],
    descriptions: [
      'Line-up de 3 DJs jusqu’à 5h du mat’.',
      'Entrée gratuite avant minuit, venez tôt !',
      'Before chez {name}, puis on file au club 🎧',
    ],
    photos: [34925485, 7715626, 9005513, 14925309, 19556999, 3279692, 9005505, 9005510],
    posts: [
      'Le line-up est tombé 🔥',
      'Pensez à vos pièces d’identité à l’entrée',
      'Qui fait le before ?',
    ],
    polls: [
      {
        question: 'On rentre comment ?',
        options: ['Noctilien', 'Taxi partagé', 'On dort chez {name}'],
      },
    ],
    chat: [
      'Le before c’est chez qui ?',
      'Il y a un vestiaire au club ?',
      'On rentre comment après ?',
      'Le DJ de 2h est incroyable apparemment',
    ],
  },
  {
    type: 'autre',
    customType: 'Brunch',
    weight: 30,
    hours: [11, 12],
    guests: [4, 10],
    privatePct: 70,
    where: 'cityOrHome',
    titles: [
      'Brunch du dimanche',
      'Brunch chez {name} 🥐',
      'Grand brunch entre amis',
      'Brunch de rentrée',
    ],
    descriptions: [
      'Viennoiseries, œufs brouillés et jus frais au programme 🥐',
      'Chacun ramène un plat sucré ou salé.',
      'On commence tard, on finit tard 😄',
    ],
    photos: [3758026, 3758045, 3757989, 4589510, 2874780, 4589506],
    posts: [
      'Je ramène des croissants 🥐',
      'Quelqu’un a une machine à gaufres ?',
      'Je fais mes fameux pancakes 🥞',
    ],
    polls: [
      { question: 'Sucré ou salé ?', options: ['Sucré 🥞', 'Salé 🥓', 'Les deux évidemment'] },
    ],
    chat: [
      'Je ramène le jus d’orange',
      'Il faut des œufs ?',
      'Je passe à la boulangerie avant',
      'J’ai encore faim rien que d’y penser 😋',
    ],
  },
  {
    type: 'autre',
    customType: 'Rando',
    weight: 30,
    hours: [8, 9],
    guests: [4, 15],
    privatePct: 20,
    where: 'outdoor',
    places: [
      'Parking du départ du sentier',
      'Devant la gare',
      'Parking du lac',
      'Entrée du parc naturel',
    ],
    titles: ['Rando du dimanche', 'Rando au lac 🥾', 'Sortie montagne', 'Rando + pique-nique'],
    descriptions: [
      'Environ 15 km et 600 m de dénivelé. Prévoyez de bonnes chaussures 🥾',
      'Pique-nique au sommet, chacun ramène le sien.',
      'Niveau tranquille, ouvert à tous !',
    ],
    photos: [3297271, 34791507, 41270991, 24879643, 1277315],
    posts: [
      'Prévoyez 2 L d’eau minimum 💧',
      'Covoiturage depuis le centre à 7h30 🚗',
      'La météo annonce du soleil ☀️',
    ],
    polls: [
      {
        question: 'Quel parcours ?',
        options: ['Facile (10 km)', 'Moyen (15 km)', 'Sportif (22 km)'],
      },
      {
        question: 'Covoiturage ?',
        options: ['J’ai une voiture', 'Je cherche une place', 'J’y vais seul'],
      },
    ],
    chat: [
      'Il faut des bâtons ?',
      'Il me reste 2 places dans la voiture',
      'On part à quelle heure du parking ?',
      'Je ramène des barres de céréales',
    ],
  },
  {
    type: 'autre',
    customType: 'Foot',
    weight: 25,
    hours: [10, 18],
    guests: [8, 16],
    privatePct: 20,
    where: 'city',
    titles: ['Foot du dimanche ⚽', 'Five entre potes', 'Tournoi de foot', 'Match retour'],
    descriptions: [
      'Match amical, tous niveaux. Chasubles fournies.',
      'On joue en 5 contre 5, 1h de terrain réservée.',
      'Revanche du mois dernier, venez nombreux ⚽',
    ],
    photos: [19347969, 37086258, 16602711, 3316945, 3319180, 30754778],
    posts: [
      'Terrain réservé de 10h à 11h ⚽',
      'Qui ramène le ballon ?',
      'Pensez aux protège-tibias',
    ],
    polls: [{ question: 'Vous êtes dispo ?', options: ['Oui', 'Non', 'Remplaçant'] }],
    chat: [
      'On est combien pour l’instant ?',
      'Je ramène le ballon',
      'Il manque un gardien',
      'Les équipes se font sur place',
    ],
  },
  {
    type: 'autre',
    customType: 'Baby shower',
    weight: 15,
    hours: [15, 16],
    guests: [8, 20],
    privatePct: 90,
    where: 'home',
    pot: true,
    titles: ['Baby shower de {name} 👶', 'Bientôt un bébé !', 'Bébé arrive bientôt 🍼'],
    descriptions: [
      'Goûter, jeux et cadeaux pour l’arrivée du bébé 👶',
      'Thème pastel, venez en couleurs douces !',
      'Venez fêter l’arrivée du bébé de {name} 🍼',
    ],
    photos: [6463600, 33158035, 35204098, 10651679, 10651684],
    posts: [
      'La cagnotte pour la poussette est ouverte 🍼',
      'Je fais un gâteau en forme de biberon',
      'Thème : pastel 🎈',
    ],
    polls: [{ question: 'Fille ou garçon ? 👶', options: ['Fille', 'Garçon', 'Surprise !'] }],
    chat: [
      'On offre quoi à {name} ?',
      'J’ai trouvé des ballons pastel',
      'Il faut ramener quelque chose ?',
    ],
  },
  {
    type: 'autre',
    customType: 'Pot de départ',
    weight: 25,
    hours: [17, 18],
    guests: [8, 25],
    privatePct: 90,
    where: 'city',
    pot: true,
    titles: ['Pot de départ de {name}', '{name} nous quitte 🥲', 'Afterwork d’au revoir'],
    descriptions: [
      '{name} part vers de nouvelles aventures, on trinque ensemble 🥂',
      'Champagne et petits fours à partir de 18h.',
      'Une carte et un cadeau commun circulent, demandez-nous !',
    ],
    photos: [6405768, 8555429, 8555215, 8555430, 8555211, 8555527, 36713386, 6405665],
    posts: [
      'Cagnotte pour le cadeau de {name} 🎁',
      'Signez la carte avant vendredi ✍️',
      'Tu vas nous manquer {name} 🥲',
    ],
    polls: [
      { question: 'Cadeau pour {name} ?', options: ['Un voyage', 'Une montre', 'Un bon cadeau'] },
    ],
    chat: [
      'Qui a la carte à signer ?',
      'J’ai participé à la cagnotte',
      'Tu pars où exactement {name} ?',
      'On commande des pizzas ?',
    ],
  },
  {
    type: 'apero',
    weight: 20,
    hours: [20, 21],
    guests: [4, 12],
    privatePct: 70,
    where: 'online',
    titles: ['Apéro visio du vendredi', 'Quiz en ligne 🧠', 'Soirée jeux en visio'],
    descriptions: [
      'Lien de la visio dans l’event, chacun prend son verre 🍷',
      'Quiz de culture générale, équipes de 3.',
      'Pour ceux qui sont loin : on se retrouve en ligne !',
    ],
    photos: [1269035, 6210604, 8762824],
    posts: ['Le lien de la visio est dans l’event 💻', 'Pensez à tester votre micro avant'],
    polls: [{ question: 'Quel thème pour le quiz ?', options: ['Cinéma', 'Musique', 'Culture G'] }],
    chat: [
      'C’est sur Meet, c’est ça ?',
      'J’ai déjà mon verre prêt 🍷',
      'On fait les équipes avant ?',
    ],
  },
];

// ---------- Textes communs ----------
// Phrases d'invités, avant l'event (place : seulement pour un event sur place)
const CHAT_BEFORE = {
  all: [
    'Salut tout le monde 👋',
    'Trop hâte !',
    'Merci pour l’invitation {name} 🙏',
    'Je serai là 👍',
  ],
  place: [
    'Vous arrivez vers quelle heure ?',
    'Je peux prendre quelqu’un en voiture',
    'Il faut ramener quelque chose ?',
    'Quelqu’un passe par la gare ?',
  ],
};
// Jour J (phrases d'invités) : phrases communes aux events sur place + selon le lieu
const CHAT_DAY = {
  place: ['J’arrive dans 10 min', 'Je suis en retard, pardon 🙈', 'Vous êtes où ?', 'J’arrive !'],
  city: ['On est devant l’entrée', 'Je cherche une place pour me garer', 'Je sors du métro'],
  home: ['C’est quel code pour l’interphone ?', 'C’est à quel étage ?', 'Je sonne !'],
  outdoor: ['Je suis au point de départ', 'Je me gare, 2 min', 'Il fait frais ce matin 🥶'],
  online: ['Je me connecte', 'Vous m’entendez ?', 'Je coupe ma caméra 2 min'],
};
const CHAT_AFTER = [
  'Merci pour l’orga {name}, c’était parfait ❤️',
  'Super moment, merci à tous !',
  'On remet ça quand ?',
  'Je partage les photos ce soir 📸',
  'Je suis encore KO 😂',
  'Trop bien, merci {name} !',
  'Vivement la prochaine',
];
const POSTS_BEFORE = [
  'Trop hâte d’y être !! 🎉',
  'Merci pour l’invitation 🙏',
  'J’arriverai un peu en retard, gardez-moi une place !',
];
const POSTS_AFTER = [
  'Les photos 📸',
  'Quel moment ! Merci {name} ❤️',
  'Quelques souvenirs 😍',
  'Merci à tous, c’était génial !',
];
const COMMENTS_BEFORE = [
  'Carrément 😍',
  'J’en suis !',
  'Bonne idée',
  'Moi aussi !',
  'Ça marche 👍',
  'Haha trop bien',
  'On sera là 🙌',
];
const COMMENTS_AFTER = [
  'Trop belles les photos 😍',
  'Quel moment !',
  'On remet ça vite',
  'Merci pour l’orga ❤️',
  'Je veux la photo en HD 😂',
];
const COUNTDOWNS = [
  'Le jour J approche ⏳',
  'Plus que quelques dodos !',
  'Le compte à rebours est lancé 🚀',
];
const POTS = ['https://www.leetchi.com/c/cagnotte-demo', 'https://www.lepotcommun.fr/pot/demo'];
const AGES = [18, 20, 25, 30, 30, 30, 35, 40, 40, 50];

// Photos Pexels vérifiées une par une pour leur thème
const photo = (id, width, height) => ({
  url: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=${width}&h=${height}&fit=crop`,
  publicId: `demo/pexels-${id}`,
  resourceType: 'image',
  width,
  height,
});

// ---------- Suppression de la démo ----------
async function clean() {
  const demoUsers = await User.find({ email: { $regex: '@demo\\.myevent$' } }, '_id');
  const userIds = demoUsers.map((user) => user._id);
  const demoEvents = await Event.find({ organiser: { $in: userIds } }, '_id');
  const eventIds = demoEvents.map((event) => event._id);

  const participants = await Participant.deleteMany({
    $or: [{ event: { $in: eventIds } }, { user: { $in: userIds } }],
  });
  const publications = await Publication.deleteMany({
    $or: [{ event: { $in: eventIds } }, { author: { $in: userIds } }],
  });
  const messages = await Message.deleteMany({
    $or: [{ event: { $in: eventIds } }, { sender: { $in: userIds } }],
  });
  await Event.deleteMany({ _id: { $in: eventIds } });
  await User.deleteMany({ _id: { $in: userIds } });

  console.log(
    `Démo supprimée : ${userIds.length} users, ${eventIds.length} events, ${participants.deletedCount} participations, ${publications.deletedCount} publications, ${messages.deletedCount} messages`,
  );
}

// ---------- Création ----------
async function createUsers() {
  const password = await bcrypt.hash('Demo1234!', 10);
  const emails = new Set();
  const users = [];
  for (let i = 0; i < NB_USERS; i++) {
    const isWoman = i % 2 === 0;
    const firstname = pick(isWoman ? WOMEN : MEN);
    const lastname = pick(LASTNAMES);
    let email = `${slug(firstname)}.${slug(lastname)}${DEMO_DOMAIN}`;
    if (emails.has(email)) email = `${slug(firstname)}.${slug(lastname)}${i}${DEMO_DOMAIN}`;
    emails.add(email);
    users.push({
      firstname,
      lastname,
      email,
      password,
      avatar: {
        url: `https://randomuser.me/api/portraits/${isWoman ? 'women' : 'men'}/${i % 100}.jpg`,
        publicId: `demo/avatar-${i}`,
      },
      city: pick(CITY_NAMES),
      isVerified: true,
      onboardingDone: true,
      token: uid2(32),
      createdAt: new Date(Date.now() - rand(30, 365) * DAY),
    });
  }
  return User.insertMany(users);
}

function pickTheme() {
  const total = THEMES.reduce((sum, theme) => sum + theme.weight, 0);
  let roll = Math.random() * total;
  return THEMES.find((theme) => (roll -= theme.weight) < 0) ?? THEMES[0];
}

function buildEvent(theme, organiser) {
  const values = {
    name: organiser.firstname,
    partner: pick(WOMEN.includes(organiser.firstname) ? MEN : WOMEN),
    age: pick(AGES),
    where: theme.where === 'cityOrHome' ? pick(['city', 'home']) : theme.where,
  };
  // Un titre trop long (prénoms longs) → on en tire un autre
  let title = fill(pick(theme.titles), values);
  for (let i = 0; i < 10 && title.length > 32; i++) title = fill(pick(theme.titles), values);

  // 30 % passés, 70 % à venir ; heure selon le thème
  const date = chance(30)
    ? new Date(Date.now() - rand(2, 120) * DAY)
    : new Date(Date.now() + rand(1, 180) * DAY);
  date.setHours(rand(theme.hours[0], theme.hours[1]), pick([0, 30]), 0, 0);

  const event = {
    title: title.slice(0, 32),
    description: fill(pick(theme.descriptions), values),
    coverImage: photo(pick(theme.photos), 1200, 800),
    type: theme.type,
    customType: theme.customType,
    date,
    visibility: chance(theme.privatePct) ? 'private' : 'public',
    showGuestList: chance(70),
    inviteToken: uid2(32),
    createdAt: new Date(Math.min(Date.now(), date.getTime()) - rand(7, 60) * DAY),
    organiser: organiser._id,
  };

  const { where } = values;
  if (where === 'online') {
    event.format = 'virtual';
    event.onlineUrl = `https://meet.google.com/${uid2(3).toLowerCase()}-${uid2(4).toLowerCase()}`;
  } else if (where === 'home') {
    event.format = 'inPerson';
    event.place = `Chez ${organiser.firstname}`; // pas de coordonnées : pas sur la carte
  } else if (where === 'outdoor') {
    event.format = 'inPerson';
    event.place = pick(theme.places);
  } else {
    const spot = pick(SPOTS.filter((s) => s.city === organiser.city));
    event.format = 'inPerson';
    event.location = {
      address: spot.address,
      postalCode: spot.postalCode,
      city: spot.city,
      type: 'Point',
      coordinates: [spot.lng + (Math.random() - 0.5) / 50, spot.lat + (Math.random() - 0.5) / 50],
    };
  }
  return { event, values };
}

function buildParticipants(event, theme, demoUsers, realUsers) {
  const rows = [
    {
      event: event._id,
      user: event.organiser,
      role: 'organiser',
      status: 'accepted',
      invitedBy: event.organiser,
    },
  ];
  const isPast = event.date < new Date();
  const others = demoUsers.filter((user) => !user._id.equals(event.organiser));

  pickMany(others, rand(theme.guests[0], theme.guests[1])).forEach((user, index) => {
    const role = index === 0 && chance(20) ? 'coorganiser' : 'guest';
    let status = isPast
      ? pick(['accepted', 'accepted', 'accepted', 'accepted', 'declined'])
      : pick(['accepted', 'accepted', 'accepted', 'invited', 'declined']);
    if (role === 'coorganiser') status = 'accepted';
    rows.push({ event: event._id, user: user._id, role, status, invitedBy: event.organiser });
  });

  realUsers.forEach((user) => {
    if (!user.demoEvents.has(String(event._id))) return;
    const role = chance(10) ? 'coorganiser' : 'guest';
    const status =
      role === 'coorganiser' || isPast
        ? 'accepted'
        : pick(['accepted', 'accepted', 'invited', 'declined']);
    rows.push({ event: event._id, user: user._id, role, status, invitedBy: event.organiser });
  });
  return rows;
}

function buildPublications(event, theme, values, people) {
  const now = new Date();
  const publications = [];
  const beforeEnd = new Date(Math.min(now, event.date));
  const base = { event: event._id };

  const post = (createdAt, content, media, url, comments) => {
    const author = authorFor(content, people, event.organiser, POSTS_BEFORE.includes(content));
    const commenters = people.filter((id) => !id.equals(author));
    return {
      ...base,
      author,
      kind: 'post',
      createdAt,
      post: {
        content: fill(content, values),
        url,
        media,
        likes: pickMany(people, rand(0, Math.min(15, people.length))),
        comments: pickMany(commenters, rand(0, 4)).map((user) => {
          const end = new Date(Math.min(now, createdAt.getTime() + 2 * DAY));
          return {
            author: user,
            content: pick(
              user.equals(event.organiser) ? comments.filter((c) => !c.includes('orga')) : comments,
            ),
            likes: pickMany(people, rand(0, 3)),
            createdAt: awake(between(createdAt, end), end),
          };
        }),
        createdAt,
      },
    };
  };

  // Avant l'event : posts d'organisation (texte), cagnotte si le thème s'y prête
  const guestPosts =
    values.where === 'online'
      ? POSTS_BEFORE.filter((text) => !text.includes('place'))
      : POSTS_BEFORE;
  pickMany([...theme.posts, ...guestPosts], rand(0, 4)).forEach((content) => {
    const url = theme.pot && content.includes('agnotte') ? pick(POTS) : undefined;
    const createdAt = awake(between(event.createdAt, beforeEnd), beforeEnd);
    publications.push(post(createdAt, content, [], url, COMMENTS_BEFORE));
  });

  // Un sondage du thème, une fois sur deux
  if (chance(50)) {
    const poll = pick(theme.polls);
    const options = poll.options.map((label) => ({ label: fill(label, values), votes: [] }));
    pickMany(people, rand(1, people.length)).forEach((user) => pick(options).votes.push(user));
    publications.push({
      ...base,
      author: authorFor(poll.question, people, event.organiser),
      kind: 'poll',
      createdAt: awake(between(event.createdAt, beforeEnd), beforeEnd),
      poll: { question: fill(poll.question, values), options },
    });
  }

  // Compte à rebours seulement pour un event à venir
  if (event.date > now && chance(30)) {
    publications.push({
      ...base,
      author: event.organiser,
      kind: 'countdown',
      createdAt: awake(between(event.createdAt, now), now),
      countdownText: pick(COUNTDOWNS),
      countdownTo: event.date,
    });
  }

  // Après l'event : les photos du thème
  const afterStart = new Date(event.date.getTime() + 3 * HOUR);
  if (afterStart < now) {
    const afterEnd = new Date(Math.min(now, event.date.getTime() + 3 * DAY));
    pickMany(POSTS_AFTER, rand(1, 2)).forEach((content) => {
      const media = pickMany(theme.photos, rand(1, 4)).map((id) => photo(id, 1080, 1080));
      const createdAt = awake(between(afterStart, afterEnd), afterEnd);
      publications.push(post(createdAt, content, media, undefined, COMMENTS_AFTER));
    });
  }

  if (publications.length && chance(15)) publications[0].pinned = true;
  return publications;
}

// Le chat en 3 temps : organisation, jour J (selon le lieu), après
function buildMessages(event, theme, values, people, accepted) {
  const now = new Date();
  const time = event.date.getTime();
  const online = values.where === 'online';
  const phases = [
    {
      lines: theme.chat,
      guestLines: online ? CHAT_BEFORE.all : [...CHAT_BEFORE.all, ...CHAT_BEFORE.place],
      count: rand(0, 15),
      start: event.createdAt,
      end: new Date(time - 3 * HOUR),
    },
    {
      lines: [],
      guestLines: online ? CHAT_DAY.online : [...CHAT_DAY.place, ...CHAT_DAY[values.where]],
      count: rand(2, 5),
      start: new Date(time - 2 * HOUR),
      end: new Date(time + HOUR),
      nightOk: true, // le jour J suit l'heure de l'event (soirée électro à 23h...)
    },
    {
      lines: CHAT_AFTER,
      count: rand(2, 6),
      start: new Date(time + 3 * HOUR),
      end: new Date(time + 3 * DAY),
    },
  ];

  const messages = [];
  phases.forEach(({ lines, guestLines = [], count, start, end, nightOk }) => {
    const last = new Date(Math.min(now, end));
    if (start >= last) return; // phase pas encore arrivée
    const all = [...lines, ...guestLines];
    const texts = pickMany(all, Math.min(count, all.length));
    const dates = texts
      .map(() => between(start, last))
      .map((date) => (nightOk ? date : awake(date, last)))
      .sort((a, b) => a - b);
    texts.forEach((text, i) =>
      messages.push({ text, guestOnly: guestLines.includes(text), createdAt: dates[i] }),
    );
  });

  let previous;
  const guests = people.filter((id) => !id.equals(event.organiser));
  // Phrase d'invité sans aucun invité accepté → on ne la garde pas
  const kept = messages.filter(
    ({ text, guestOnly }) => guests.length || !(guestOnly || text.includes('{name}')),
  );
  return kept.map(({ text, guestOnly, createdAt }, index) => {
    const pool = guestOnly || text.includes('{name}') ? guests : people;
    // Pas deux messages d'affilée du même expéditeur (si possible)
    const choices = pool.filter((id) => !id.equals(previous));
    const sender = pick(choices.length ? choices : pool);
    previous = sender;
    // Les 5 derniers ne sont pas lus par tout le monde → des non-lus pour vos comptes
    const readers =
      index < kept.length - 5 ? accepted : pickMany(accepted, rand(0, accepted.length));
    const readBy = [sender, ...readers.filter((id) => !id.equals(sender))];
    return { event: event._id, sender, content: fill(text, values), readBy, createdAt };
  });
}

(async () => {
  try {
    await mongoose.connection.asPromise();
    console.log(`Base visée : ${mongoose.connection.name}`);
    await clean();
    if (process.argv.includes('--clean')) return;

    const demoUsers = await createUsers();
    const demoIds = new Set(demoUsers.map((user) => String(user._id)));
    const realUsers = await User.find({ email: { $not: /@demo\.myevent$/ } }, '_id').lean();

    const drafts = Array.from({ length: NB_EVENTS }, () => {
      const theme = pickTheme();
      return { theme, ...buildEvent(theme, pick(demoUsers)) };
    });
    const events = await Event.insertMany(drafts.map((draft) => draft.event));

    // Chaque vrai compte est invité à 20-35 faux events (dont des privés)
    realUsers.forEach((user) => {
      user.demoEvents = new Set(pickMany(events, rand(20, 35)).map((event) => String(event._id)));
    });

    const participants = [];
    const publications = [];
    const messages = [];
    events.forEach((event, i) => {
      const { theme, values } = drafts[i];
      const rows = buildParticipants(event, theme, demoUsers, realUsers);
      participants.push(...rows);
      const accepted = rows.filter((row) => row.status === 'accepted').map((row) => row.user);
      const demoAccepted = accepted.filter((id) => demoIds.has(String(id)));
      publications.push(...buildPublications(event, theme, values, demoAccepted));
      messages.push(...buildMessages(event, theme, values, demoAccepted, accepted));
    });

    await Participant.insertMany(participants);
    await Publication.insertMany(publications);
    await Message.insertMany(messages);

    console.log(
      `Démo créée : ${demoUsers.length} users, ${events.length} events, ${participants.length} participations, ${publications.length} publications, ${messages.length} messages`,
    );
    console.log(
      `${realUsers.length} comptes existants invités à des faux events. Connexion démo : ${demoUsers[0].email} / Demo1234!`,
    );
  } catch (error) {
    console.error('Seed impossible :', error.message);
  } finally {
    await mongoose.disconnect();
  }
})();
