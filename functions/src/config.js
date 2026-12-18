// All wedding details live here. Edit this file, restart the server, done.
// Dates are Lagos time (WAT, UTC+1).

module.exports = {
  couple: {
    bride: 'Sarah',
    groom: 'Damilare',
    brideFull: 'Oluwafunmilayo Emem',
    groomFull: 'Oluwadamilare David',
    monogram: 'SD',
    hashtag: 'The Making of Oluwabioye',
    surname: 'Oluwabioye',
  },

  families: {
    bride: 'Deacon Paul & Deaconess Grace Ahmed',
    groom: 'Late Engr. Abiodun & Mrs Jennifer Abioye',
  },

  // Wedding day. The weekday on every page is calculated from this date.
  date: '2026-12-17',

  events: {
    church: {
      key: 'church',
      name: 'Wedding Ceremony',
      time: '10:00 AM',
      startsAt: '2026-12-17T10:00:00+01:00',
      venue: 'The Redeemed Christian Church of God',
      venueLine2: 'Garden of Peace, Region 52 Headquarters',
      address: '78/80 Falolu Road, Surulere, Lagos',
      mapUrl: 'https://www.google.com/maps/search/?api=1&query=78%2F80%20Falolu%20Road%2C%20Surulere%2C%20Lagos',
    },
    trad: {
      key: 'trad',
      name: 'Traditional Wedding & Reception',
      time: '2:00 PM',
      startsAt: '2026-12-17T14:00:00+01:00',
      venue: 'SCFN Multipurpose Hall',
      venueLine2: 'Sickle Cell Foundation Nigeria Centre',
      address: 'Ishaga Rd, Idi-Araba, Surulere, Lagos 101241',
      mapUrl: 'https://maps.google.com/?q=Sickle+Cell+Foundation+Nigeria+Idi-Araba+Surulere+Lagos',
    },
  },

  colours: [
    { name: 'Navy Blue', hex: '#14213A' },
    { name: 'Champagne', hex: '#C9A56B' },
  ],

  rsvpBy: '2026-11-30',

  contacts: [
    { name: 'Busayo', phone: '+234 808 806 8669' },
    { name: 'Hope', phone: '+234 903 002 2185' },
  ],

  // Shown on the public homepage (church wedding). Keep traditional-wedding details out of here.
  publicNotes: [
    // e.g. 'Please be seated by 9:45 AM.'
  ],

  // Public RSVP for the church wedding at /rsvp: records who is expected in church. `open` is the default;
  // the couple can switch it on or off in Edit website. maxParty is the most people one reply can bring.
  churchRsvp: { open: true, maxParty: 6 },

  // Gift registry on withjoy.com. Paste your registry link here.
  registryUrl: 'https://wishgum.com/w/sarahdamilare_',

  // Shown only on private traditional-wedding invitations (/i/CODE).
  notes: [
    'Strictly by invitation. Please bring your access card (printed or on your phone).',
    'Each access card admits one guest.',
    'No children, please.',
    'If you are coming with a driver, a driver meal card will be provided on request.',
  ],

  // Add the couple's story here when the final copy is ready.
  story: [],

  // Full-screen couple photo at the top of the homepage (public site only: web/site-assets/public/img).
  // A photo uploaded in Edit website replaces it.
  hero: {
    photo: '/img/couple.jpg',
    note: '',  // short personal welcome, e.g. 'We can’t wait to celebrate with you.'
  },

  // Gallery. Put photos in public/img/gallery/ and list them here.
  gallery: [
    // { src: '/img/gallery/01.jpg', caption: 'Lekki, 2024' },
  ],

  // Wax-seal envelope opening, shown once per visit.
  intro: { home: true, invite: true },

  // Your designed invitation cards. On private invites the guest's name is set into the trad card.
  invitationArt: {
    church: '/img/invite-church.jpg',
    trad: '/img/invite-trad.jpg',
    // Where the guest's name sits on the trad card (% from top, size in % of card width): the gap under "Cordially invites".
    nameSlot: { top: 21.75, maxSize: 7.6 },
    // Where the guest's access code is written, under "Access Code:" (% from top and left, size in % of card width).
    codeSlot: { top: 78.9, left: 30.8, size: 3.6 },
  },

  // The church invitation card made for people and groups in the admin (Church invitations). Their name goes in
  // the box under "Cordially invite"; there is no access code, as the church wedding is open to all.
  churchCard: {
    art: '/img/church-card.jpg',
    // % from top, and largest size in % of card width: the line inside the box. The box is wide, so names
    // up to 40 characters stay on one line (two lines would be no bigger), shrinking from 22 characters on.
    nameSlot: { top: 30.2, maxSize: 6, wrapAt: 40, fit: 22 },
    ink: '#00193d',
  },

  // Gifts section on the homepage. Shows the registry button plus any accounts listed here.
  gifts: {
    message: 'Your presence is the greatest gift. We are grateful for your love and support.',
    accounts: [
      // { bank: 'Wema Bank', name: 'Oluwadamilare Abioye', number: '0000000000' },
    ],
  },

  // WhatsApp / SMS invitation text. {name}, {link}, {rsvpBy} are filled in per guest.
  // This is for the private traditional wedding invitation.
  // Script fonts the website editor offers for guests' names on the traditional card.
  nameFonts: ['Pinyon Script', 'Cookie', 'MonteCarlo', 'Lavishly Yours'],

  // WhatsApp Business (Cloud API): the sending number and the approved template. The token is the WHATSAPP_TOKEN secret.
  // churchTemplate is the church-wedding invitation, sent with the church card (README: Templates).
  // reminderTemplate is the countdown reminder sent before the day (README: Templates).
  // thanksTemplate is the thank-you sent after the wedding to everyone on both lists (README: Templates).
  whatsapp: {
    phoneNumberId: '1170328419507856', businessAccountId: '27648081441479141', template: 'oluwabioye_invitation',
    churchTemplate: 'oluwabioye_church_invitation', reminderTemplate: 'oluwabioye_countdown', thanksTemplate: 'oluwabioye_thank_you',
  },
  // The countdown reminder's line about the guest's day, by the events they are invited to. One line each:
  // WhatsApp template values can't hold line breaks.
  reminderDetails: {
    church: 'The Wedding Ceremony is at 10:00 AM at RCCG Garden of Peace, Region 52 Headquarters, 78/80 Falolu Road, Surulere.',
    trad: 'The Making of Oluwabioye starts at 2:00 PM. Please come with your access card, which is in your invitation.',
    both: 'The Wedding Ceremony is at 10:00 AM at RCCG Garden of Peace, Surulere, and The Making of Oluwabioye starts at 2:00 PM. Please come with your access card, which is in your invitation.',
  },
  // Sent with the church card. {rsvp} becomes a line with the RSVP link while the church RSVP is open.
  churchMessage:
    'Dear {name},\n\nSarah & Damilare joyfully invite you to their wedding on {weekday}, 17 December 2026 at 10:00 AM, at RCCG Garden of Peace, Region 52 Headquarters, 78/80 Falolu Road, Surulere, Lagos.\n\nDetails and directions: {link}{rsvp}\n\nWe look forward to celebrating with you.',
  // For guests invited to both the church wedding and the traditional wedding ({name}, {link}, {rsvpBy} as above).
  bothMessage:
    'Dear {name},\n\nSarah & Damilare joyfully invite you to their wedding on {weekday}, 17 December 2026:\n\nWedding Ceremony, 10:00 AM, at RCCG Garden of Peace, Region 52 Headquarters, 78/80 Falolu Road, Surulere, Lagos.\n\nThe Making of Oluwabioye, our traditional wedding and reception, 2:00 PM in Lagos.\n\nThis invitation is personal to you. Please don\'t share the link.\nYour invitation, RSVP and access card: {link}\n\nKindly RSVP by {rsvpBy}.\n\n#TheMakingOfOluwabioye',
  // For guests invited to the traditional wedding only. Guests invited to the church wedding only get churchMessage.
  inviteMessage:
    'Dear {name},\n\nSarah & Damilare joyfully invite you to The Making of Oluwabioye, our traditional wedding and reception, on {weekday}, 17 December 2026 at 2:00 PM in Lagos.\n\nThis invitation is personal to you. Please don\'t share the link.\nYour invitation, RSVP and access card: {link}\n\nKindly RSVP by {rsvpBy}.\n\n#TheMakingOfOluwabioye',
};
