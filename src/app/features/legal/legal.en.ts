import { LegalTexts } from './legal-content';

export const legalEn: LegalTexts = {
  privacy: {
    title: 'Privacy policy',
    summary: [
      'We keep only what your team needs to follow up with its customers: your account and the data your company puts into {app}.',
      'We do not sell personal information, we do not share it for advertising, and we do not use advertising or analytics cookies.',
      'The data lives in Google Cloud (Firebase), in the United States. Email notices are sent through Resend.',
      'You can ask for a copy of your data, correct it or delete it by writing to {email}.',
    ],
    sections: [
      {
        id: 'who-we-are',
        title: 'Who we are',
        blocks: [
          '{app} is a CRM for small sales teams: it tracks potential customers (deals), their contacts and the next follow-up actions. It is provided by {operator} (“we”, “us”), a {state} corporation based in {city}, United States.',
          'This policy explains what personal information {app} handles, why, who it is shared with and what you can do about it. It covers the web app, its emails and the forms that send data to {app}.',
        ],
      },
      {
        id: 'roles',
        title: 'Your company and us',
        blocks: [
          'Each company that uses {app} has its own space. The data about its customers and prospects (contacts, deals, history, invoices) is decided on and entered by that company: the company is responsible for it, and we process it on its behalf, only to provide the service. Under California law, we act as its service provider.',
          'We are responsible for the data in your own account and for the access requests we receive on the sign-in page.',
          'If you are a customer or prospect of a company that uses {app} and want to know what data it holds about you, or want it deleted, the quickest way is to ask that company. You can also write to us and we will let it know.',
        ],
      },
      {
        id: 'data',
        title: 'What we collect',
        blocks: [
          {
            list: [
              [
                'Your account',
                'name, email, profile photo (if you sign in with Google), the company or companies you belong to, your role (admin or sales rep) and whether your access is active. Your password is stored encrypted by Firebase Authentication; we never see it.',
              ],
              [
                'Sign-ins and sign-outs',
                'the date and time of your last sign-in and sign-out, and whether the session ended for inactivity. Your company admins can see it.',
              ],
              [
                'What your company enters',
                'contacts (name, company, email, phone, address, notes), deals with their service and price, the history of calls, messages, meetings and notes, next actions, the catalog, company details, and invoices with their payments (amount, method and date; never card or account numbers). Also the contact lists it imports.',
              ],
              [
                "Your company's website forms",
                'if your company connects its website, what a visitor types in the form (name, email, phone, company, message and the form’s own questions), the page it was sent from and the campaign tags (UTM) in the address.',
              ],
              [
                'Access requests',
                'if you request access from the sign-in page: name, company, email, phone and message (the last two optional) and the page language.',
              ],
              [
                'Deletion log',
                'when an admin deletes something, {app} keeps a copy of what was deleted, who did it and when, so the company can review or recover a mistake.',
              ],
              [
                'Technical data',
                'Google, which hosts {app}, logs technical details of each request (such as IP address and browser) to run and protect the service. We do not use them to track or profile you.',
              ],
            ],
          },
          'We do not ask for sensitive information (such as Social Security numbers, health data or card numbers), and we ask you not to store it in {app}.',
        ],
      },
      {
        id: 'use',
        title: 'How we use it',
        blocks: [
          {
            list: [
              'To give you access and keep you signed in: confirming your email, recovering your password and signing you out after 10 minutes of inactivity.',
              'To let your company work with its data: agenda, deals, reports, invoices and leads coming in from its websites.',
              'To send service emails: account confirmation, password links, alerts about a new lead from the website and alerts about access requests.',
              'To answer your access request and provide support.',
              'To protect the service: enforcing each role’s permissions, stopping spam and detecting misuse.',
              'To meet legal obligations.',
            ],
          },
          'We do not use the data for advertising, we do not sell it or share it with third parties for cross-context behavioral advertising, and we do not use it for purposes other than those described here.',
        ],
      },
      {
        id: 'sharing',
        title: 'Who we share it with',
        blocks: [
          'Inside your company, each person sees what their role allows: admins see everything; a sales rep sees all contacts, but only their own deals, history and next actions.',
          'Outside your company, only with those who help us provide the service, and only as needed:',
          {
            list: [
              [
                'Google (Firebase and Google Cloud)',
                'hosting, database, sign-in, server functions and key storage. The servers are in the United States.',
              ],
              ['Resend', 'delivery of email alerts.'],
              ['Google Sign-In', 'if you choose to sign in with Google, Google confirms your name, email and photo to us.'],
            ],
          },
          'As platform administrators, we may access a company’s data to support it, set it up or fix a problem. We do so only for that purpose.',
          'We may also disclose data when the law requires it (for example, a court order) or to protect the rights and safety of people and of the service. If the service changed hands, the data would remain protected by this policy and we would let you know.',
        ],
      },
      {
        id: 'google',
        title: 'Data from your Google account',
        blocks: [
          'If you sign in with Google, we only receive your name, your email and your profile photo. We use them solely to identify you in {app} and to show who did what. We do not access your Gmail, contacts, calendar or Google files.',
          '{app}’s use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements. We do not transfer it to third parties except to provide the service, we do not use it for advertising, and nobody reads it except to provide support with your permission, for security or when the law requires it.',
        ],
      },
      {
        id: 'storage',
        title: 'Storage in your browser',
        blocks: [
          '{app} does not use advertising or analytics cookies. It stores in your browser only what it needs to work: your signed-in session (Firebase Authentication), your chosen language, the last company you entered, your preferred deals view and the time of your last activity (for the inactivity sign-out, shared across tabs). Signing out or clearing the site’s data in your browser removes it.',
        ],
      },
      {
        id: 'retention',
        title: 'How long we keep it',
        blocks: [
          'We keep the data while your account or your company’s account is active, because it is the service itself. What an admin deletes disappears from the app right away; its copy in the deletion log stays until the company asks us to remove it or closes its account.',
          'When a company stops using {app} and asks us to, we delete its data within 45 days, except what the law requires us to keep. Access requests that do not go ahead are deleted after 12 months.',
        ],
      },
      {
        id: 'security',
        title: 'Security',
        blocks: [
          'All communication is encrypted (HTTPS). The database rules check on the server who may read or change each piece of data, each company is kept apart from the others, and your email must be confirmed before you can sign in. Website keys are stored only as an encrypted fingerprint, and provider keys in a secrets vault.',
          'No system is foolproof. If an incident affects your data, we will notify you or your company as the law requires.',
        ],
      },
      {
        id: 'rights',
        title: 'Your rights',
        blocks: [
          'Depending on where you live (for example, in California under the CCPA as amended by the CPRA, or in other states with privacy laws), you have the right to:',
          {
            list: [
              ['Know and access', 'what data we hold about you, why, and who we share it with, and get a copy in a portable format.'],
              ['Correct', 'inaccurate data. You can change much of it yourself in the app.'],
              ['Delete', 'your data, except what we must keep by law.'],
              ['Opt out of sale', 'object to the sale or sharing of your data for advertising. We do neither.'],
              ['Non-discrimination', 'using these rights does not change the service you get.'],
            ],
          },
          'To use them, write to {email} from your account email or the one you gave us. We may ask you to confirm your identity before we answer, and an authorized agent may make the request for you with your written permission. We respond within 45 days. If your data sits in a company’s space, we will pass your request on to it.',
        ],
      },
      {
        id: 'children',
        title: 'Children',
        blocks: [
          '{app} is a business tool and is not directed at anyone under 16. We do not knowingly collect data from minors; if you believe this has happened, write to us and we will delete it.',
        ],
      },
      {
        id: 'changes',
        title: 'Changes to this policy',
        blocks: [
          'If we change this policy, we will update the date above. If the change is significant, we will announce it in the app or by email before it takes effect.',
        ],
      },
      {
        id: 'contact',
        title: 'Contact',
        blocks: [
          'For any question about this policy or your data, write to {operator}: {email}. The conditions for using the service are in the {terms}.',
        ],
      },
    ],
  },

  terms: {
    title: 'Terms of use',
    summary: [
      'Use {app} for your company’s legitimate work and respect the people whose data you keep.',
      'The data your company enters belongs to it; we only use it to provide the service.',
      'Your company decides how to contact its customers and is responsible for following the laws that govern it.',
      'The service is provided as is; we do our best to keep it working well and available.',
    ],
    sections: [
      {
        id: 'acceptance',
        title: 'Acceptance',
        blocks: [
          'These terms govern the use of {app}, provided by {operator} (“we”, “us”). By signing in to or using {app}, you accept these terms and the {privacy}. If you use {app} on behalf of a company, you also accept them for that company and confirm you are allowed to.',
        ],
      },
      {
        id: 'service',
        title: 'The service',
        blocks: [
          '{app} is a web app for sales teams to track potential customers, schedule and complete follow-ups, prepare invoices and receive leads from their website forms.',
          'Access is by invitation: we set up each company and its admin invites the team. We may improve, change or retire features; if a change removes something important, we will give reasonable notice.',
        ],
      },
      {
        id: 'accounts',
        title: 'Your account',
        blocks: [
          {
            list: [
              'Each account belongs to one person. Do not share your password or your access.',
              'Give accurate details and use an email that is yours: it must be confirmed to sign in.',
              'You are responsible for what is done with your account. If you think someone got in without permission, change your password and tell us.',
            ],
          },
        ],
      },
      {
        id: 'companies',
        title: 'Companies and admins',
        blocks: [
          'Each company’s admin decides who gets in and with what role, and can remove access, reassign work, archive and delete data. The company is responsible for what its users do in {app}.',
          'The company is responsible for the data about its customers and prospects. In particular, it agrees to:',
          {
            list: [
              'Have a lawful basis to keep that data and to contact those people.',
              'Follow the laws on commercial calls, texts and emails (such as the TCPA, CAN-SPAM and do-not-call lists), and respect anyone who asks not to be contacted.',
              'Tell visitors on its own websites, in its own privacy policy, that form submissions go to its CRM.',
              'Handle access and deletion requests from its customers and prospects; we will help when needed.',
            ],
          },
        ],
      },
      {
        id: 'acceptable-use',
        title: 'Acceptable use',
        blocks: [
          'You may not use {app} to:',
          {
            list: [
              'Do anything illegal, fraudulent or deceptive, or harass anyone.',
              'Send spam or contact people who have not given permission where the law requires it.',
              'Store especially sensitive data: Social Security numbers, health data, full card or bank account numbers, or data about minors.',
              'Try to get in where you have no permission, bypass access rules, test security without authorization or disrupt the service.',
              'Copy the service in bulk or by automated means, except through the ways it offers (such as website intake).',
            ],
          },
          'If someone breaks these rules, we may suspend their access or their company’s. Where possible, we will warn first and give a chance to fix it.',
        ],
      },
      {
        id: 'your-data',
        title: 'Your data',
        blocks: [
          'The data your company enters in {app} belongs to it. It gives us permission to store, process and display it only as needed to provide the service, as the {privacy} explains. Your company may ask us for a copy of its data at any time.',
        ],
      },
      {
        id: 'invoices',
        title: 'Invoices',
        blocks: [
          '{app} helps prepare invoices with the details and tax rate the company sets up. The company is responsible for its invoices, prices and taxes being correct and lawful. {app} does not charge customers or process payments: it only records the ones the company enters.',
        ],
      },
      {
        id: 'fees',
        title: 'Fees',
        blocks: ['If using {app} has a cost, it will be agreed in writing with each company before any charge begins.'],
      },
      {
        id: 'ip',
        title: 'Ownership of the service',
        blocks: [
          'The app, its design, its brand and its code belong to us or our licensors. These terms give you the right to use {app}, not to own it. If you send us suggestions, we may use them freely to improve the service.',
        ],
      },
      {
        id: 'termination',
        title: 'Suspension and closing',
        blocks: [
          'Your company may stop using {app} at any time and ask us to close its account and give it a copy of its data. We may suspend or close an account that breaks these terms or, with reasonable notice, stop offering the service. After closing, data is deleted as the {privacy} explains.',
        ],
      },
      {
        id: 'warranty',
        title: 'No warranties',
        blocks: [
          'We work to keep {app} running well and available, but it is provided “as is” and “as available”. To the extent the law allows, we do not guarantee that it will be uninterrupted or error-free, or fit for a particular purpose. We recommend not relying on {app} as the only copy of critical information.',
        ],
      },
      {
        id: 'liability',
        title: 'Limitation of liability',
        blocks: [
          'To the extent the law allows, we are not liable for indirect damages, or for lost sales, profits or data arising from the use of {app}. Our total liability is limited to what your company paid us for the service in the previous 12 months or, if it paid nothing, to 100 US dollars.',
          'The company agrees to defend us against third-party claims caused by the data it enters or by how it contacts its customers in breach of these terms or the law.',
        ],
      },
      {
        id: 'law',
        title: 'Governing law',
        blocks: [
          'These terms are governed by the laws of the State of {state} and the federal laws of the United States. Before any claim, write to us so we can try to resolve it in good faith. If that is not possible, the competent courts of {state} will decide it.',
        ],
      },
      {
        id: 'changes',
        title: 'Changes to these terms',
        blocks: [
          'If we change these terms, we will update the date above and announce significant changes in the app or by email before they take effect. Continuing to use {app} afterwards means you accept them.',
        ],
      },
      {
        id: 'contact',
        title: 'Contact',
        blocks: ['For any question about these terms, write to {operator}: {email}.'],
      },
    ],
  },
};
