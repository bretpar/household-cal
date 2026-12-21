import { createFileRoute } from "@tanstack/react-router";

import { LegalPageLayout } from "@/components/LegalPageLayout";
import { SUPPORT_EMAIL } from "@/lib/support-contact";

const LOGO_IMAGE_URL =
  "https://ourfamilycalendar.com/__l5e/assets-v1/1cbc3ae6-235d-438e-9bff-3eace728929e/logo.png";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — Our Family Calendar" },
      { name: "description", content: "Privacy Policy for Our Family Calendar." },
      { property: "og:title", content: "Privacy Policy — Our Family Calendar" },
      { property: "og:description", content: "Privacy Policy for Our Family Calendar." },
      { property: "og:image", content: LOGO_IMAGE_URL },
      { name: "twitter:image", content: LOGO_IMAGE_URL },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "index, follow" },
    ],
    links: [{ rel: "canonical", href: "https://ourfamilycalendar.com/privacy" }],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <LegalPageLayout title="Privacy Policy">
      <p className="text-muted-foreground">
        <strong>Effective Date:</strong> August 25, 2026
      </p>
      <p className="text-muted-foreground">
        <strong>Last Updated:</strong> December 21, 2026
      </p>

      <p className="text-muted-foreground">
        Our Family Calendar is owned and operated by Parker Med LLC, a Washington limited liability company.
        Parker Med LLC ("we," "us," or "our") is the operator of the Service and the controller
        responsible for your personal information. We respect your privacy.
        This Privacy Policy explains how we collect, use, store, and protect information when you
        use our website, applications, and related services (collectively, the "Service").
      </p>

      <p className="text-muted-foreground">
        By using the Service, you acknowledge the practices described in this Privacy Policy.
      </p>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">1. Information We Collect</h2>

        <h3 className="text-lg font-semibold">Account Information</h3>
        <p className="text-muted-foreground">
          When you create or use an account, we may collect information such as:
        </p>
        <ul className="list-disc space-y-1 pl-6 text-muted-foreground">
          <li>Name</li>
          <li>Email address</li>
          <li>Account and household membership information</li>
          <li>Account role or permissions</li>
          <li>Authentication and login information</li>
          <li>Preferences and settings</li>
        </ul>
        <p className="text-muted-foreground">
          Passwords are handled through our authentication systems and are not intended to be stored
          by us in readable form.
        </p>

        <h3 className="text-lg font-semibold">Family and Household Information</h3>
        <p className="text-muted-foreground">
          The Service allows users to organize information about their household. Depending on how
          you use the Service, this may include:
        </p>
        <ul className="list-disc space-y-1 pl-6 text-muted-foreground">
          <li>Family member names, nicknames, or initials</li>
          <li>Family member colors or identifiers</li>
          <li>Activities and schedules</li>
          <li>Calendar events, including event locations and addresses entered or imported by users</li>
          <li>School, childcare, work, appointment, travel, and activity information</li>
          <li>Babysitter or caregiver schedules</li>
          <li>Household membership, invitations, and caregiver relationships</li>
          <li>Caregiver contact records, including names and optional email addresses</li>
          <li>Caregiver timesheets, scheduled and actual work times, hours, approvals, and notes</li>
          <li>Caregiver compensation classification, already-paid hours, payment status, and payment-method or compensation information entered in notes</li>
          <li>Notes and other information entered by users</li>
        </ul>
        <p className="text-muted-foreground">
          Users control the information they choose to enter into the Service.
        </p>
        <p className="text-muted-foreground">
          We store household membership, invitations, and caregiver relationships to support shared
          calendars and access permissions. Timesheet compensation and payment information records information entered
          by users; Our Family Calendar does not process payments, transfer funds, or provide payroll
          or tax services. Payment-method notes (for example, “Paid via Venmo”) do not connect a payment
          account or initiate a payment. Avoid entering bank account or payment-card details.
        </p>

        <h3 className="text-lg font-semibold">Calendar Information</h3>
        <p className="text-muted-foreground">
          If you choose to connect a third-party calendar service, such as Google Calendar, we may
          access calendar information necessary to provide the features you authorize.
        </p>
        <p className="text-muted-foreground">
          This may include calendar names, event titles, dates, times, recurrence information,
          descriptions, locations or addresses, and other calendar metadata.
        </p>
        <p className="text-muted-foreground">
          We use this information to provide calendar synchronization and related features. We do not
          access a third-party calendar unless you choose to connect it and authorize the requested
          permissions.
        </p>
        <p className="text-muted-foreground">
          Google Calendar connections can read calendar information and create, update, or delete
          events as required by your authorized synchronization settings. Connection credentials are
          stored encrypted on our servers. You may disconnect Google through the Service's connection
          controls or revoke access in your Google account.
        </p>
        <p className="text-muted-foreground">
          Read-only iCloud calendar subscriptions use a calendar feed link you provide, not your
          Apple account password. We store the link encrypted and periodically retrieve supported
          event data from the feed provider. Anyone with a public calendar link may be able to read
          that calendar; protect the link and disable sharing at the provider when appropriate.
          OFC does not write changes back to iCloud through these subscriptions.
        </p>
        <p className="text-muted-foreground">
          An ICS file import sends the calendar file contents to the Service to parse supported
          event fields and save them as editable OFC events. It does not maintain a live connection
          to the original file. Imported events may synchronize to Google if the destination calendar
          is connected to Google. Removing a subscription or connection does not revoke copies you
          previously imported or shared.
        </p>

        <h3 className="text-lg font-semibold">Communications</h3>
        <p className="text-muted-foreground">
          If you use invitation, notification, reminder, or scheduling features, we may process
          names, email addresses, event information, and other information necessary to deliver those
          communications.
        </p>

        <h3 className="text-lg font-semibold">Technical Information and Published-App Analytics</h3>
        <p className="text-muted-foreground">
          Lovable provides hosting and active visitor analytics for our published Service. Its
          analytics uses no cookies, stores nothing on your device, does not keep IP addresses, and
          does not identify visitors or recognize returning visitors. It records pages visited,
          referral sources, country, browser, operating system, device type, time on page, page speed,
          errors, and clicks on buttons and links. Country-level information is not precise GPS
          location. Lovable collects this data for us.{' '}
          <a href="https://lovable.dev/privacy" className="underline underline-offset-2">
            Lovable's privacy policy
          </a>{' '}
          explains how it handles it.
        </p>
        <p className="text-muted-foreground">
          We record clicks and other actions for every visitor, unless your browser sends a Global
          Privacy Control signal. We count basic visit statistics for every visitor: pages visited,
          time on page, page speed and errors. This uses no cookies and doesn't identify you.
          Detailed analytics data is kept for 90 days and visit summaries and daily totals for a year.
        </p>
        <p className="text-muted-foreground">
          On our public production website, Google Tag Manager manages optional analytics measurement.
          How it starts depends on where you are. For visitors located in the United States, basic
          website analytics is on by default and no cookie banner is shown; you can turn it off at
          any time through Cookie settings in the footer. For visitors anywhere else, or where we
          cannot determine your location, it stays off until you accept through the cookie banner
          or Cookie settings. Your location is taken from the country our hosting network reports
          for your connection and is used only for this decision. A choice you have already made
          and a Global Privacy Control signal are always respected, wherever you are. It
          does not load in the native iPhone app, for signed-in visitors, or on account, calendar,
          invitation, authentication or other private pages. Page addresses are measured without
          query strings, except standard campaign labels (UTM tags). Our custom events contain only a fixed button name and
          placement; we do not intentionally send names, email addresses, calendar contents,
          authentication tokens or private URLs. Google may receive technical information such as your
          browser, device, public page path and interactions, and optional analytics cookies may be used
          while analytics is on. You can change your choice through Cookie settings or enable Global Privacy
          Control to keep analytics off.
        </p>

        <h3 className="text-lg font-semibold">Diagnostics and Security Logs</h3>
        <p className="text-muted-foreground">
          Published-app diagnostics include browser JavaScript errors and unhandled rejections,
          error names, messages and stack traces, failed resource loads, and page-performance
          measurements. OFC also forwards errors caught by its page error boundary with the page
          path and boundary context to Lovable's error reporting. This is browser error reporting,
          not a claim that OFC collects native iOS operating-system crash dumps.
        </p>
        <p className="text-muted-foreground">
          Separately, hosting, authentication and application services process request and security
          information, such as IP addresses, request paths, timestamps, response status, authentication
          events, and server errors. Calendar synchronization and authorization retries retain status
          and error information to support troubleshooting. These operational records can relate to
          an account, household, calendar or connection; they are not covered by the visitor analytics
          statement that visitors are not identified. Error messages or paths can contain information
          involved in the failed operation. We use these records for reliability, support and security.
          Lovable's server-log tools provide access to up to 180 days of request and server logs;
          retention for other authentication, application and provider records may differ.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">2. How We Use Information</h2>
        <p className="text-muted-foreground">We may use information to:</p>
        <ul className="list-disc space-y-1 pl-6 text-muted-foreground">
          <li>Create and maintain user accounts</li>
          <li>Provide household and family-calendar functionality</li>
          <li>Display and synchronize calendar events</li>
          <li>Manage household members, invitations, and permissions</li>
          <li>Send invitations, reminders, notifications, and other requested communications</li>
          <li>Maintain and improve the Service</li>
          <li>Understand page visits and feature usage</li>
          <li>Diagnose technical problems</li>
          <li>Protect against fraud, abuse, and unauthorized access</li>
          <li>Provide customer support</li>
          <li>Comply with applicable legal obligations</li>
        </ul>
        <p className="text-muted-foreground">We do not sell your personal information.</p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">3. Google User Data</h2>
        <p className="text-muted-foreground">
          If you connect your Google account, our use of information received from Google APIs will
          comply with applicable Google API Services User Data policies.
        </p>
        <p className="text-muted-foreground">
          Google Calendar information is accessed only as necessary to provide the calendar features
          you authorize.
        </p>
        <p className="text-muted-foreground">
          We do not sell Google user data or use Google Calendar data for advertising.
        </p>
        <p className="text-muted-foreground">
          You can revoke the Service's access to your Google account through your Google account
          permissions or through available connection controls within the Service.
        </p>

        <h3 className="text-lg font-semibold">Sign in with Apple</h3>
        <p className="text-muted-foreground">
          If you choose Sign in with Apple, Apple supplies an account identifier and may supply your
          name and email address. If you choose Hide My Email, we use the private relay email address
          Apple provides; delivery depends on Apple's relay service. Apple processes sign-in requests
          under its own privacy policy. Signing in with Apple does not itself grant access to your
          iCloud calendars.
        </p>
        <p className="text-muted-foreground">
          We store Apple authorization codes and refresh credentials encrypted on our servers for
          authorized exchange, retry and account-deletion revocation. Codes have a limited validity
          period; encryption does not mean every stored record is immediately deleted at expiry.
          After an account deletion request is accepted, we attempt to revoke the Apple token.
          Failed revocations may retain an encrypted credential in a retry queue. If a usable token
          is unavailable or automatic revocation cannot complete, use Apple's Sign in with Apple
          settings, select Our Family Calendar, and choose “Stop Using.” Removing Apple's authorization
          does not itself delete your OFC account; use OFC's Delete Account option for that.
        </p>

        <h3 className="text-lg font-semibold">Optional Read-Only AI Assistant Access</h3>
        <p className="text-muted-foreground">
          Compatible AI assistants can access OFC only when you authorize the connection. Our existing
          assistant integration exposes read-only household, calendar and event information, including
          event titles, dates, locations and notes. It follows your existing household and calendar
          permissions; it cannot create, edit or delete events and does not expose timesheet records
          through its current tools. The assistant provider receives information returned to it and
          handles that information under its own policies. Consider what you share before approving.
        </p>
        <p className="text-muted-foreground">
          You may deny a new authorization request. To stop using an existing connection, remove or
          disconnect OFC in the assistant provider's connection settings where available. OFC does not
          currently provide an in-app control to revoke an individual assistant authorization grant.
          Contact us if you need help stopping access. Disconnecting does not erase information already
          received by an assistant provider; its retention and deletion options apply to those copies.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">4. Household Sharing</h2>
        <p className="text-muted-foreground">
          Our Family Calendar is designed to allow information to be shared among members of a
          household.
        </p>
        <p className="text-muted-foreground">
          Depending on their permissions, household members may be able to view information such as:
        </p>
        <ul className="list-disc space-y-1 pl-6 text-muted-foreground">
          <li>Calendar events</li>
          <li>Family member assignments</li>
          <li>Activities</li>
          <li>Schedules</li>
          <li>Event details</li>
          <li>Household information</li>
        </ul>
        <p className="text-muted-foreground">
          You should only invite people you trust to your household.
        </p>
        <p className="text-muted-foreground">
          Household owners and administrators are responsible for deciding who receives access and
          what information is entered into the Service.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">5. Information About Children</h2>
        <p className="text-muted-foreground">
          Our Family Calendar may be used by parents or guardians to organize schedules and activities
          involving children.
        </p>
        <p className="text-muted-foreground">
          The Service is intended to be managed by adults and is not intended for children to
          independently create accounts or provide personal information without appropriate parental
          or guardian involvement.
        </p>
        <p className="text-muted-foreground">
          Parents and guardians should avoid entering unnecessary sensitive information about
          children.
        </p>
        <p className="text-muted-foreground">
          If you believe personal information about a child has been collected improperly, please
          contact us so that we can investigate and, when appropriate, remove it.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">6. Service Providers</h2>
        <p className="text-muted-foreground">
          We may use third-party service providers to operate portions of the Service, including
          providers of:
        </p>
        <ul className="list-disc space-y-1 pl-6 text-muted-foreground">
          <li>Hosting and cloud infrastructure</li>
          <li>Authentication</li>
          <li>Database services</li>
          <li>Email delivery</li>
          <li>Calendar integrations</li>
          <li>Error monitoring and security</li>
          <li>Analytics</li>
        </ul>
        <p className="text-muted-foreground">
          These providers may process information on our behalf as necessary to provide their services.
          This includes Lovable infrastructure and services supporting authentication and email
          delivery, Google Calendar when connected, Apple for Sign in with Apple or iCloud feeds,
          and the calendar feed providers you select. Authorized assistant providers receive the
          read-only data you request. Our pages also load fonts from Google Fonts, which involves
          sending requests and associated technical information to Google. Google Tag Manager manages
          optional public-website analytics as described above. Lovable's visitor analytics does not
          identify visitors; account services and operational diagnostics are separate as explained above.
        </p>
        <p className="text-muted-foreground">
          We may also disclose information when required by law or when reasonably necessary to
          protect the rights, safety, and security of our users, the Service, or others.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">7. Data Retention</h2>
        <p className="text-muted-foreground">
          We retain information for as long as reasonably necessary to provide the Service, maintain
          legitimate business records, comply with legal obligations, resolve disputes, and protect
          the security of the Service.
        </p>
        <p className="text-muted-foreground">
          When an account or household is deleted, associated information may be deleted or anonymized
          subject to technical, legal, security, and backup-retention requirements. Account deletion
          preserves shared household information when required for remaining members and ownership
          protections. External authorization cleanup may continue through bounded retries after
          deletion is accepted; we do not promise immediate deletion from third-party services or
          removal of copies other people already received.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">8. Data Security</h2>
        <p className="text-muted-foreground">
          We use reasonable administrative, technical, and organizational safeguards designed to
          protect information from unauthorized access, disclosure, alteration, or destruction.
          Access permissions limit household and caregiver information. In the supported native iPhone
          app, calendar display snapshots can be stored encrypted with a device-only Keychain key,
          file protection and exclusion from device backups. These snapshots do not include timesheet
          records or authentication tokens. Browser storage also supports sessions, preferences and
          scoped display caches. These functional storage uses are separate from visitor analytics.
        </p>
        <p className="text-muted-foreground">
          However, no internet-based service or method of electronic storage can guarantee absolute
          security.
        </p>
        <p className="text-muted-foreground">
          Users are responsible for protecting their account credentials and should notify us if they
          believe their account has been compromised.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">9. Your Choices</h2>
        <p className="text-muted-foreground">
          Depending on the Service's available features, you may be able to:
        </p>
        <ul className="list-disc space-y-1 pl-6 text-muted-foreground">
          <li>Review or update account information</li>
          <li>Change household permissions</li>
          <li>Remove household members</li>
          <li>Disconnect third-party calendar integrations</li>
          <li>Delete calendar information</li>
          <li>Delete your account</li>
          <li>Request deletion or correction of certain personal information</li>
        </ul>
        <p className="text-muted-foreground">
          You may also revoke permissions granted to third-party services directly through those
          providers.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">10. Cookies and Similar Technologies</h2>
        <p className="text-muted-foreground">
          We may use cookies, local storage, and similar technologies that are necessary for
          authentication, security, preferences, and operation of the Service.
        </p>
        <p className="text-muted-foreground">
          Our hosting provider sets one strictly necessary cookie. It makes sure every page you load
          comes from the same version of the site. It holds no information about you and expires
          within 7 days. This hosting cookie is separate from authentication storage and Lovable's
          cookie-free visitor analytics.
        </p>
        <p className="text-muted-foreground">
          Analytics and diagnostics collection are described above. Optional Google analytics cookies
          are controlled by Cookie settings, which is available in the footer worldwide. They are on by
          default for visitors in the United States and stay off elsewhere until you accept. This installation does not add
          advertising measurement. If we introduce advertising or additional nonessential tracking in
          the future, this Privacy Policy may be updated accordingly.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">11. Business Transfers</h2>
        <p className="text-muted-foreground">
          If the Service or its assets are involved in a merger, acquisition, financing,
          reorganization, or sale, information may be transferred as part of that transaction,
          subject to applicable law.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">12. Changes to This Privacy Policy</h2>
        <p className="text-muted-foreground">
          We may update this Privacy Policy from time to time.
        </p>
        <p className="text-muted-foreground">
          When we make material changes, we may provide notice through the Service, by email, or by
          updating the effective date shown above.
        </p>
        <p className="text-muted-foreground">
          Continued use of the Service after an updated Privacy Policy becomes effective constitutes
          acknowledgment of the updated policy to the extent permitted by law.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">13. Contact Us</h2>
        <p className="text-muted-foreground">
          Questions or requests regarding this Privacy Policy or your personal information may be
          submitted to us by email:
        </p>
        <p className="font-semibold">
          Our Family Calendar
          <br />
          <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-2">
            {SUPPORT_EMAIL}
          </a>
        </p>
        <p className="text-muted-foreground">ourfamilycalendar.com</p>
      </section>
    </LegalPageLayout>
  );
}
