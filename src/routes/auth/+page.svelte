<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import ArrowRight from 'lucide-svelte/icons/arrow-right';
	import { ROUTES, type LoginResponse, type VerifyResponse } from '#lib/api/contract.ts';
	import Logo from '#lib/ui/site/Logo.svelte';
	import { errorMessage, send } from '#lib/ui/site/http.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** Where to go after signing in. Only same-site paths are accepted. */
	const next = $derived(
		typeof data.next === 'string' && data.next.startsWith('/') && !data.next.startsWith('//') ? data.next : '/dashboard'
	);

	let step = $state<'email' | 'code'>('email');
	let email = $state('');
	let code = $state('');
	let busy = $state(false);
	let error = $state('');
	let notice = $state('');
	/** Only set in local development, where no email is sent. */
	let devCode = $state('');

	let emailInput = $state<HTMLInputElement>();
	let codeInput = $state<HTMLInputElement>();

	const codeReady = $derived(/^\d{6}$/.test(code));

	async function requestCode(resend = false) {
		const address = email.trim();
		if (busy) return;
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
			error = 'Enter a full email address, like name@example.com.';
			return;
		}
		busy = true;
		error = '';
		notice = '';
		try {
			const reply = await send<LoginResponse>(ROUTES.login, { body: { email: address } });
			email = address;
			devCode = reply?.devCode ?? '';
			code = '';
			step = 'code';
			if (resend) notice = devCode ? 'A new code was made.' : 'A new code is on its way.';
			await tick();
			codeInput?.focus();
		} catch (err) {
			error = errorMessage(err, 'Could not send a code. Try again.');
		} finally {
			busy = false;
		}
	}

	async function verify() {
		if (busy) return;
		if (!codeReady) {
			error = 'The code is six digits.';
			return;
		}
		busy = true;
		error = '';
		notice = '';
		try {
			await send<VerifyResponse>(ROUTES.verify, { body: { email, code } });
			await goto(next, { invalidateAll: true });
		} catch (err) {
			error = errorMessage(err, 'That code did not work. Check it and try again.');
			code = '';
			await tick();
			codeInput?.focus();
		} finally {
			busy = false;
		}
	}

	async function changeEmail() {
		step = 'email';
		code = '';
		devCode = '';
		error = '';
		notice = '';
		await tick();
		emailInput?.focus();
	}

	function useDevCode() {
		code = devCode;
		error = '';
		codeInput?.focus();
	}

	function onCodeInput(event: Event & { currentTarget: HTMLInputElement }) {
		code = event.currentTarget.value.replace(/\D/g, '').slice(0, 6);
		event.currentTarget.value = code;
	}
</script>

<svelte:head>
	<title>Sign in · OpenMangaCanvas</title>
</svelte:head>

<div class="omc-backdrop flex min-h-dvh flex-col">
	<header class="relative mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
		<a href="/" class="rounded-md" aria-label="OpenMangaCanvas home">
			<Logo size="h-8" />
		</a>
		<a href="/" class="text-sm font-medium text-muted hover:text-fg">Back to home</a>
	</header>

	<main class="relative mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pt-6 pb-24">
		<div class="rounded-2xl border border-line bg-surface p-6 shadow-[8px_8px_0_0_var(--color-brand)] sm:p-8">
			<p class="eyebrow">{step === 'email' ? 'Step 1 of 2' : 'Step 2 of 2'}</p>

			{#if step === 'email'}
				<h1 class="headline mt-3 text-4xl text-fg">Sign in</h1>
				<p class="mt-3 text-sm leading-relaxed text-muted">
					Enter your email and we will send you a six-digit code. If you are new, this also creates your
					account.
				</p>

				<form
					class="mt-7 grid gap-4"
					novalidate
					onsubmit={(event) => {
						event.preventDefault();
						void requestCode();
					}}
				>
					<div>
						<label class="label" for="auth-email">Email address</label>
						<input
							bind:this={emailInput}
							bind:value={email}
							id="auth-email"
							name="email"
							type="email"
							class="field py-3 text-base"
							autocomplete="email"
							autocapitalize="none"
							spellcheck="false"
							placeholder="name@example.com"
							required
							aria-invalid={error ? 'true' : undefined}
							aria-describedby={error ? 'auth-error' : undefined}
						/>
					</div>
					{#if error}
						<p id="auth-error" class="text-sm text-danger" role="alert">{error}</p>
					{/if}
					<button type="submit" class="btn btn-primary w-full py-3 text-base" disabled={busy}>
						{busy ? 'Sending…' : 'Send me a code'}
						{#if !busy}<ArrowRight size={18} aria-hidden="true" />{/if}
					</button>
				</form>
			{:else}
				<h1 class="headline mt-3 text-4xl text-fg">Enter your code</h1>
				<p class="mt-3 text-sm leading-relaxed text-muted">
					{#if devCode}
						No email was sent to <span class="font-medium break-all text-fg">{email}</span>. Use the code shown
						below.
					{:else}
						We sent a six-digit code to <span class="font-medium break-all text-fg">{email}</span>. It can take
						a minute to arrive.
					{/if}
				</p>

				{#if devCode}
					<div class="mt-5 rounded-xl border border-dashed border-warn/60 bg-surface-2 p-4" role="note">
						<p class="text-xs font-semibold tracking-wider text-warn uppercase">Local development</p>
						<p class="mt-1.5 text-sm leading-relaxed text-muted">
							No mail service is configured on this server, so the code is shown here instead of being
							emailed.
						</p>
						<div class="mt-3 flex flex-wrap items-center gap-3">
							<code class="rounded-lg bg-ink px-3 py-1.5 font-mono text-xl font-semibold tracking-[0.3em] text-fg">{devCode}</code>
							<button type="button" class="btn btn-light btn-sm" onclick={useDevCode}>Use this code</button>
						</div>
					</div>
				{/if}

				<form
					class="mt-6 grid gap-4"
					novalidate
					onsubmit={(event) => {
						event.preventDefault();
						void verify();
					}}
				>
					<div>
						<label class="label" for="auth-code">Six-digit code</label>
						<input
							bind:this={codeInput}
							value={code}
							oninput={onCodeInput}
							id="auth-code"
							name="code"
							type="text"
							class="field py-3 text-center font-mono text-2xl font-semibold tracking-[0.4em]"
							inputmode="numeric"
							autocomplete="one-time-code"
							pattern="[0-9]{'{6}'}"
							maxlength="6"
							placeholder="000000"
							required
							aria-invalid={error ? 'true' : undefined}
							aria-describedby={error ? 'auth-error' : undefined}
						/>
					</div>
					{#if error}
						<p id="auth-error" class="text-sm text-danger" role="alert">{error}</p>
					{/if}
					{#if notice}
						<p class="text-sm text-ok" role="status">{notice}</p>
					{/if}
					<button type="submit" class="btn btn-primary w-full py-3 text-base" disabled={busy || !codeReady}>
						{busy ? 'Checking…' : 'Sign in'}
					</button>
				</form>

				<div class="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
					<button type="button" class="btn btn-ghost btn-sm" onclick={changeEmail} disabled={busy}>
						Use a different email
					</button>
					<button type="button" class="btn btn-ghost btn-sm" onclick={() => requestCode(true)} disabled={busy}>
						Send a new code
					</button>
				</div>
			{/if}
		</div>

		<p class="mt-8 text-center text-xs leading-relaxed text-faint">
			There is no password. Each code works once and expires after a short time.
		</p>
	</main>
</div>
