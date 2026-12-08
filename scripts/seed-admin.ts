import 'dotenv/config';
import { z } from 'zod';

const validateAdminEnv = () => {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || 'System Admin';

  const emailCheck = z.string().email().safeParse(email);
  if (!email || !emailCheck.success) {
    console.error('[seed:admin] Error: ADMIN_EMAIL must be set to a valid email address.');
    process.exit(1);
  }

  if (!password || password.length < 12) {
    console.error(
      '[seed:admin] Error: ADMIN_PASSWORD is required and must be at least 12 characters long.'
    );
    process.exit(1);
  }

  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);

  if (!hasUpper || !hasLower || !hasDigit || !hasSymbol) {
    console.error(
      '[seed:admin] Error: ADMIN_PASSWORD must include uppercase, lowercase, number, and symbol characters.'
    );
    process.exit(1);
  }

  return { email: emailCheck.data, password, name };
};

const run = async () => {
  const { email, password, name } = validateAdminEnv();

  let prismaClient: { $disconnect: () => Promise<void> } | undefined;

  try {
    const [{ prisma }, { auth }] = await Promise.all([
      import('../src/app/lib/prisma.js'),
      import('../src/app/lib/auth.js'),
    ]);
    prismaClient = prisma;

    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        role: true,
        emailVerified: true,
        deletedAt: true,
      },
    });

    if (existingUser) {
      if (existingUser.deletedAt) {
        throw new Error(
          `User ${existingUser.email} is soft-deleted (deletedAt is set). Restore or purge the record before bootstrapping.`
        );
      }

      if (existingUser.role === 'ADMIN' && existingUser.emailVerified) {
        await prisma.admin.upsert({
          where: { userId: existingUser.id },
          update: {},
          create: {
            userId: existingUser.id,
            designation: 'System Administrator',
          },
        });
        console.log(
          `[seed:admin] Admin user (${existingUser.email}) already exists with ADMIN role. No changes needed.`
        );
        return;
      }

      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: existingUser.id },
          data: {
            role: 'ADMIN',
            emailVerified: true,
          },
        });

        await tx.admin.upsert({
          where: { userId: existingUser.id },
          update: {},
          create: {
            userId: existingUser.id,
            designation: 'System Administrator',
          },
        });
      });

      console.log(
        `[seed:admin] Promoted existing user (${existingUser.email}) from ${existingUser.role} to ADMIN.`
      );
      return;
    }

    const signUpResult = await auth.api.signUpEmail({
      body: {
        email,
        password,
        name,
      },
    });

    const createdUserId = signUpResult?.user?.id;
    if (!createdUserId) {
      throw new Error('Better Auth signUpEmail did not return a created user ID.');
    }

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: createdUserId },
        data: {
          role: 'ADMIN',
          emailVerified: true,
        },
      });

      await tx.admin.upsert({
        where: { userId: createdUserId },
        update: {},
        create: {
          userId: createdUserId,
          designation: 'System Administrator',
        },
      });

      // Remove the blank Student placeholder created by the auth signup hook
      await tx.student.deleteMany({
        where: {
          userId: createdUserId,
          schoolGrade: null,
        },
      });
    });

    console.log(`[seed:admin] Created new ADMIN user (${email}).`);
  } catch (error) {
    console.error(
      '[seed:admin] Failed:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    process.exitCode = 1;
  } finally {
    if (prismaClient) {
      await prismaClient.$disconnect();
    }
  }
};

await run();
