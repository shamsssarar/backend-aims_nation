import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { prisma } from './prisma.js'; // Your prisma client instance
import { envVars } from '../config/env.js';
import bcrypt from 'bcryptjs';

export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: 'postgresql',
  }),
  secret: envVars.BETTER_AUTH_SECRET,
  baseURL: envVars.BETTER_AUTH_URL, // Your backend URL
  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: 'STUDENT',
        input: false,
      },
      deletedAt: {
        type: 'date',
        required: false,
        input: false,
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: envVars.REQUIRE_EMAIL_VERIFICATION,
    password: {
      // 👈 Tell better-auth how to hash and verify using bcrypt
      hash: async (password) => {
        return await bcrypt.hash(password, 10);
      },
      verify: async ({ hash, password }) => {
        return await bcrypt.compare(password, hash);
      },
    },
  },

  trustedOrigins: [
    envVars.FRONTEND_URL,
    envVars.BETTER_AUTH_URL,
    'https://aims-nation-frontend.vercel.app',
    ...(envVars.NODE_ENV !== 'production' ? ['http://localhost:3000'] : []),
  ].filter(Boolean), // Allow CORS for our frontend

  advanced: {
    defaultCookieAttributes: {
      sameSite: 'none',
      secure: true,
    },
  },
  ...(envVars.GOOGLE.GOOGLE_CLIENT_ID && envVars.GOOGLE.GOOGLE_CLIENT_SECRET
    ? {
        socialProviders: {
          google: {
            clientId: envVars.GOOGLE.GOOGLE_CLIENT_ID,
            clientSecret: envVars.GOOGLE.GOOGLE_CLIENT_SECRET,
          },
        },
      }
    : {}),

  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          // Only generate a default Student profile for STUDENT accounts
          const role = ((user as any).role as string | undefined) ?? 'STUDENT';
          if (role !== 'STUDENT') return;

          await prisma.student.upsert({
            where: { userId: user.id },
            update: {},
            create: {
              userId: user.id,
            },
          });
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const dbUser = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { deletedAt: true },
          });
          if (!dbUser || dbUser.deletedAt) {
            throw new APIError('FORBIDDEN', {
              message: 'This account has been deactivated.',
            });
          }
          return { data: session };
        },
      },
    },
  },
  // You can configure session limits, JWTs, etc., here later
});
