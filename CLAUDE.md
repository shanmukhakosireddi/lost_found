# CLAUDE.md

This file provides guidance to Claude Code (`claude.ai/code`) when working in this repository.

Read this file before making changes. Follow the architecture, project requirements, and development rules below.

**IMPORTANT: All project requirements and constraints in this document are mandatory. They must be strictly followed throughout development. Do not ignore, bypass, or silently change them.**

Do not make major architectural decisions or introduce new technologies without discussing them first.

## Project Overview

**The Lost & Found Detective** is an AI-powered platform that matches lost and found items using image, description, and location analysis, verifies ownership, and helps users safely recover their belongings.

The platform is designed for colleges, campuses, educational institutions, and large events.

The application will be a responsive Progressive Web App (PWA), accessible through a browser and installable on supported devices.

It must support multiple users accessing the same platform from phones, tablets, and laptops, with shared cloud-hosted data.

## User Roles and Permissions

The application has two primary account roles: **User** and **Admin**.

### 1. User

A regular user can act as either a person who lost an item or a person who found an item. These are not separate account roles. The same account must support both activities.

**A regular user can:**

- Register, log in, and manage their profile.
- Select or join an available college, institution, or event venue.
- Submit a lost-item report with an image, description, and approximate location.
- Submit a found-item report with an image, description, and the location where the item was found.
- View and manage their own submitted reports.
- Receive multiple ranked potential matches for their lost or found reports.
- View relevant information about potential matches without accessing another user's private information.
- Initiate an ownership claim for a potential match.
- Answer predefined and AI-generated ownership verification questions.
- Communicate with the other party through the platform when permitted by the claim workflow.
- Coordinate the recovery and handover of an item.
- Confirm when an item has been successfully recovered.
- View the status of their claims and reports.

**User restrictions:**

- Users must not access another user's private reports, personal information, or verification answers.
- Users must not view the finder's private identifying details about an item.
- Users must not access administrative features or modify venue configurations.
- Users must not approve their own ownership claims or override verification decisions.
- Users must only access resources they are authorized to view or modify.

### 2. Admin

An Admin is an authorized college, institution, or event staff member responsible for managing their assigned venue and overseeing the lost-and-found process.

Admin access must be separate from regular user access and protected by role-based authorization.

**An Admin can:**

- Access a dedicated administrative dashboard.
- Manage their assigned college, institution, or event venue.
- Configure venue areas, buildings, floors, zones, and map information.
- View and manage lost-item and found-item reports belonging to their assigned venue.
- Monitor active, unresolved, claimed, and recovered items.
- Review ownership claims that the AI marks as inconclusive.
- Manually investigate disputed ownership claims.
- Approve or reject claims after reviewing the available evidence.
- Request additional information from users when necessary.
- Review suspicious reports and investigate potential misuse.
- Take appropriate action on problematic reports or accounts within their authorization.
- Monitor the overall recovery process and resolve administrative issues.

**Admin restrictions:**

- Admins must only manage venues and data assigned to them.
- An Admin must not automatically receive access to every venue on the platform.
- Admin actions must be authorized and recorded where appropriate.
- Administrative permissions must not be granted to regular users.
- Sensitive user information must only be accessible when required for an authorized administrative task.

### Role-Based Access Control

Implement proper role-based access control (RBAC) on the backend.

Hiding administrative buttons or pages in the frontend is not sufficient security.

Every protected API endpoint must independently verify the authenticated user's role and permissions.

The backend must enforce venue-level access restrictions so that users and admins cannot access data belonging to unauthorized venues.

Never trust a role, user ID, or venue ID supplied by the frontend without validating it against the authenticated session or token and database.

## Core Features

1. **Lost Item Reporting:** Users can report lost belongings by providing an image, description, and approximate location.
2. **Found Item Reporting:** Users can submit found-item reports with images, descriptions, and the location where the item was found.
3. **AI-Powered Matching:** Analyse reports and return multiple ranked potential matches.
4. **Ownership Verification:** Ask claimants questions about unique item characteristics and evaluate their answers against private information provided by the finder.
5. **Adaptive Verification:** Generate additional questions when the initial answers are insufficient, with a maximum of three additional rounds.
6. **Real-Time Communication:** Allow claimants and finders to communicate and coordinate item recovery according to the claim workflow.
7. **Admin Dashboard:** Allow authorized staff to manage venues, review disputed claims, investigate suspicious reports, and oversee recovery.

## Architecture

The application uses separate frontend, backend, and AI services.

- **Frontend:** React + Vite + Tailwind CSS.
- **Backend:** Node.js + Express.
- **AI Service:** Python + FastAPI.
- **Database:** MongoDB Atlas.
- **Image Storage:** Cloudinary.
- **Real-Time Communication:** Socket.IO.
- **LLM Provider:** OpenRouter.
- **Image and Text Embeddings:** Cloudflare Workers AI with EmbeddingGemma 2 is the proposed solution. Validate its performance and free-tier limits before finalizing.
- **Location Matching:** Haversine distance calculations and venue-specific area relationships.

### Service Responsibilities

**Frontend**

- Responsive PWA for mobile, tablet, and desktop.
- Lost and found reporting interfaces.
- Match results and ownership verification interfaces.
- User authentication and dashboards.
- Real-time chat interface.
- Separate administrative dashboard with role-specific access.

**Node.js Backend**

- Authentication and authorization.
- Role-based and venue-level access control.
- User, venue, lost-report, and found-report management.
- API endpoints and request validation.
- Database operations.
- Chat and notification coordination.
- Communication with the Python AI service.

**Python AI Service**

- Image and text embedding generation through the selected embedding provider.
- Candidate analysis and similarity calculations.
- Location proximity scoring.
- Final match ranking.
- Ownership verification orchestration.
- Communication with the LLM provider when required.

### AI Matching Pipeline

Matching must follow this sequence:

1. Filter reports using basic criteria such as venue, item category, and active status.
2. Analyse the remaining candidates using image similarity, text similarity, and location proximity.
3. Combine normalized signals using an explainable ranking algorithm.
4. Apply timestamp relevance as an additional factor.
5. Return multiple ranked potential matches.

Image similarity and location are the highest-priority signals. Description similarity provides supporting evidence.

Do not combine raw embedding similarities and location distances directly. Normalize and calibrate the signals before calculating the final score.

Do not ask an LLM to invent similarity scores. Use deterministic scoring logic for ranking.

Missing images, descriptions, or locations must not automatically prevent report submission. The matching system should work with available information and account for missing signals.

### Ownership Verification

- The finder provides private identifying details about the item.
- The claimant answers predefined questions.
- The AI evaluates specificity, consistency, and supporting evidence.
- If necessary, generate adaptive follow-up questions.
- Allow a maximum of three additional question rounds.
- Possible outcomes: verified, inconclusive, or rejected due to strong contradictions.
- Inconclusive cases must be available for manual admin review.

Never reveal the finder's private identifying details to the claimant.

Do not claim that AI can reliably detect lies through psychological analysis, writing style, or confidence. Evaluate evidence and consistency instead.

### Location System

Use venue-specific locations with the following hierarchy:

- Venue
- Area
- Floor or zone
- Optional map coordinates
- Optional landmark or additional note

Support both predefined location selection and interactive maps.

Users must be able to provide approximate locations when they do not remember the exact location.

Do not expose precise private locations in public match results or chat.

## UI/UX Direction

Use [Sunday in Brooklyn](https://www.sundayinbrooklyn.com/) as a visual inspiration reference.

The application should feel polished, modern, editorial, and carefully designed rather than like a generic admin dashboard.

Prioritize:

- Strong visual hierarchy.
- Generous whitespace.
- Clear typography.
- High-quality image presentation.
- Simple navigation.
- Clean and intuitive reporting flows.
- Smooth, purposeful interactions.
- Responsive layouts across devices.

Do not copy the reference website's branding, assets, or exact design. Adapt its visual direction to a trustworthy lost-and-found product.

The application should prioritize usability and clarity over decorative elements.

## Strict Hackathon Constraints

**These constraints are NON-NEGOTIABLE. They must be followed throughout the entire development process.**

1. **Public GitHub Repository:** The GitHub repository must remain public.
2. **Exactly One Branch:** The repository must contain exactly one Git branch. Do not create additional branches for features, testing, or experiments.
3. **Total Repository Size Below 10 MB:** The ENTIRE Git repository must remain below 10 MB, including its Git history and repository contents. This is a total repository size limit, not a per-file limit.
4. **Cloud Deployment:** The application must be deployable to cloud infrastructure.
5. **No Local-Only Dependencies:** Do not introduce dependencies that require the developer's machine to run the application.
6. **Secrets Protection:** API keys, credentials, tokens, and secrets must never be committed to GitHub.
7. **Environment Configuration:** Use environment variables for configuration and provide appropriate example environment files without real secrets.
8. **Asset Restrictions:** Avoid large datasets, model weights, unnecessary binary assets, and other files that could increase repository size.
9. **Repository Monitoring:** Check repository size regularly, including Git history, and prevent commits that would violate the 10 MB limit.
10. **Deployment Compatibility:** Consider cloud hosting limitations, free-tier quotas, memory, execution time, and service availability when implementing features.

**Before committing any changes, verify that the total repository size will remain below 10 MB. If a proposed implementation risks violating any constraint, stop and explain the issue before proceeding.**

Never sacrifice these constraints for convenience.

## Development Rules

1. Understand the existing code before modifying it.
2. Do not create unnecessary files, folders, abstractions, or dependencies.
3. Do not implement features that have not been discussed or approved.
4. Do not change the agreed architecture without explaining the reason first.
5. Prefer simple, maintainable solutions over unnecessary complexity.
6. Keep frontend, backend, and AI responsibilities separate.
7. Validate all incoming API data.
8. Handle loading, error, and empty states properly.
9. Never expose API keys, private user data, or sensitive item details.
10. Write modular code with clear naming and consistent conventions.
11. Do not silently ignore errors or use fake data as a substitute for failed API requests.
12. Do not claim a feature works unless it has been tested.
13. Preserve existing working functionality when making changes.
14. Check the impact of changes across frontend, backend, AI services, and database interactions.

## Mandatory Testing and Verification

**Testing is compulsory. Claude must not consider a task complete simply because the code has been written.**

After implementing or modifying functionality:

1. Run the relevant automated tests.
2. Add or update tests for new functionality and changed behaviour.
3. Run frontend linting and production build checks when frontend code changes.
4. Run backend tests when backend code changes.
5. Run AI service tests when Python AI code changes.
6. Test API integrations and service communication when affected.
7. Test authentication, authorization, and role restrictions whenever access-control logic changes.
8. Check important success, failure, loading, empty, and edge cases.
9. Verify that existing functionality has not been broken by the changes.
10. Fix test failures and regressions before declaring the task complete.
11. Re-run the relevant tests after applying fixes.
12. Verify that the application builds and starts successfully.

When practical, run end-to-end tests covering the complete user workflow, not just isolated functions.

If a test cannot be run because a service, API key, environment variable, or external dependency is unavailable, clearly explain what could not be verified. Never pretend a test passed when it was not executed.

Before reporting completion, provide a concise summary of:

- What was implemented.
- Files or major components changed.
- Tests and checks executed.
- Test results.
- Any remaining issues or unverified behaviour.

**A feature is complete only when its implementation and relevant verification are complete.**

## How to Work With the Developer

The developer is learning software engineering and AI engineering while building this project.

- Work incrementally, one feature or logical task at a time.
- Explain the purpose of important architectural and implementation decisions.
- Before implementing a major feature, explain the proposed approach and wait for approval.
- Do not generate the entire application in one step.
- Do not rush ahead to future features.
- When something is unclear, ask before making assumptions.
- When multiple approaches exist, explain the trade-offs and recommend one.
- Prefer understanding and correctness over generating large amounts of code quickly.

**Important:** The goal is to build a working, tested, secure, deployable, well-structured application while strictly respecting every hackathon constraint—not merely a convincing UI prototype.