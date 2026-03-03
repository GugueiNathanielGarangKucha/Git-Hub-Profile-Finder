class GitHubProfileFinder {
    constructor() {
        this.apiBase = 'https://api.github.com';
        this.languageChart = null;
        this.commitChart = null;
        this.contributionChart = null;
        this.currentPage = 1;
        this.reposPerPage = 30;
        this.allRepos = [];
        this.cache = new Map();
        this.searchHistory = JSON.parse(localStorage.getItem('searchHistory') || '[]');
        this.favorites = JSON.parse(localStorage.getItem('favorites') || '[]');
        this.rateLimitStatus = null;
        this.autocompleteIndex = -1;
        this.autocompleteTimeout = null;
        this.initializeEventListeners();
        this.initializeTheme();
        this.initializeKeyboardShortcuts();
        this.loadSearchHistory();
        this.checkRateLimitStatus();
    }

    initializeEventListeners() {
        const searchBtn = document.getElementById('searchBtn');
        const usernameInput = document.getElementById('usernameInput');
        
        searchBtn.addEventListener('click', () => this.searchProfile());
        usernameInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                this.searchProfile();
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                this.navigateAutocomplete(1);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                this.navigateAutocomplete(-1);
            } else if (e.key === 'Escape') {
                this.hideAutocomplete();
            }
        });
        
        // Autocomplete input handling
        usernameInput.addEventListener('input', (e) => {
            clearTimeout(this.autocompleteTimeout);
            const value = e.target.value.trim();
            
            if (value.length < 2) {
                this.hideAutocomplete();
                return;
            }
            
            // Debounce autocomplete
            this.autocompleteTimeout = setTimeout(() => {
                this.showAutocomplete(value);
            }, 300);
        });
        
        // Show/hide search history on focus/blur
        usernameInput.addEventListener('focus', () => {
            const value = usernameInput.value.trim();
            if (value.length >= 2) {
                this.showAutocomplete(value);
            } else if (this.searchHistory.length > 0) {
                const historyContainer = document.getElementById('searchHistory');
                historyContainer.classList.remove('hidden');
            }
        });
        
        usernameInput.addEventListener('blur', () => {
            // Delay hiding to allow clicking on autocomplete items
            setTimeout(() => {
                this.hideAutocomplete();
                // Don't hide search history immediately, let it be controlled by focus/click
            }, 200);
        });
        
        // Click outside to close autocomplete and search history
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.search-input-wrapper') && !e.target.closest('.search-history')) {
                this.hideAutocomplete();
                const historyContainer = document.getElementById('searchHistory');
                historyContainer.classList.add('hidden');
            }
        });
    }

    async searchProfile() {
        const username = document.getElementById('usernameInput').value.trim();
        
        if (!username) {
            this.showError('Please enter a GitHub username');
            return;
        }

        // Check if we have cached results first
        const cachedProfile = this.getFromCache(`profile_${username}`);
        const cachedRepos = this.getFromCache(`repos_${username}_1`);
        
        if (cachedProfile && cachedRepos) {
            console.log('Using cached results for', username);
            this.displayProfile(cachedProfile);
            await this.createLanguageChart(cachedRepos);
            await this.createCommitChart([]); // Commits not cached
            await this.createContributionGraph([]);
            this.displayRepositoryList(cachedRepos);
            this.displayRepositoryTopics(cachedRepos);
            this.showResults();
            this.showError('📋 Showing cached results. Some data may be outdated.', 'info');
            return;
        }

        // Check rate limit before making requests
        if (this.rateLimitStatus && this.rateLimitStatus.remaining < 5) {
            const resetTime = new Date(this.rateLimitStatus.reset * 1000);
            const waitMinutes = Math.ceil((resetTime - new Date()) / 1000 / 60);
            throw new Error(`API rate limit critical (${this.rateLimitStatus.remaining} requests left). Resets in ${waitMinutes} minutes. Please use cached results.`);
        }

        this.showLoading(true);
        this.hideError();
        this.addToSearchHistory(username);

        try {
            // First, try to fetch the user profile to verify the user exists
            const profileData = await this.fetchUserProfile(username);
            
            // Then fetch repositories (this might fail if user has no repos)
            let reposData = [];
            try {
                reposData = await this.fetchAllRepos(username);
            } catch (repoError) {
                console.warn('Could not fetch repositories:', repoError.message);
                // Continue with empty repos array
            }
            
            // Fetch commits (this might also fail) - skip for now to save API calls
            let commitData = [];
            // Skip commits to save API calls during rate limit periods
            if (this.rateLimitStatus && this.rateLimitStatus.remaining > 20) {
                try {
                    commitData = await this.fetchUserCommits(username);
                } catch (commitError) {
                    console.warn('Could not fetch commits:', commitError.message);
                }
            }

            this.displayProfile(profileData);
            await this.createLanguageChart(reposData);
            await this.createCommitChart(commitData);
            await this.createContributionGraph(commitData);
            this.displayRepositoryList(reposData);
            this.displayRepositoryTopics(reposData);
            
            this.showResults();
        } catch (error) {
            this.showError(error.message);
        } finally {
            this.showLoading(false);
        }
    }

    async fetchUserProfile(username) {
        const cacheKey = `profile_${username}`;
        const cached = this.getFromCache(cacheKey);
        if (cached) return cached;

        const response = await fetch(`${this.apiBase}/users/${username}`);
        
        // Update rate limit status from response headers
        this.updateRateLimitStatus(response);
        
        if (!response.ok) {
            if (response.status === 404) {
                throw new Error(`User '${username}' not found`);
            } else if (response.status === 403) {
                const resetTime = response.headers.get('X-RateLimit-Reset');
                const resetDate = resetTime ? new Date(parseInt(resetTime) * 1000) : null;
                const waitTime = resetDate ? Math.ceil((resetDate - new Date()) / 1000 / 60) : 'a few';
                throw new Error(`API rate limit exceeded. Resets in ${waitTime} minutes. Try again later or use cached results.`);
            } else {
                throw new Error(`Failed to fetch user profile (HTTP ${response.status})`);
            }
        }
        
        const profile = await response.json();
        this.setCache(cacheKey, profile, 10 * 60 * 1000); // 10 minutes
        return profile;
    }

    async fetchUserRepos(username, page = 1) {
        const cacheKey = `repos_${username}_${page}`;
        const cached = this.getFromCache(cacheKey);
        if (cached) return cached;

        const response = await fetch(`${this.apiBase}/users/${username}/repos?per_page=${this.reposPerPage}&page=${page}&sort=updated`);
        
        if (!response.ok) {
            if (response.status === 404) {
                throw new Error(`User '${username}' not found or has no repositories`);
            } else if (response.status === 403) {
                const resetTime = response.headers.get('X-RateLimit-Reset');
                const resetDate = resetTime ? new Date(parseInt(resetTime) * 1000) : null;
                const waitTime = resetDate ? Math.ceil((resetDate - new Date()) / 1000 / 60) : 'a few';
                throw new Error(`API rate limit exceeded. Resets in ${waitTime} minutes. Try again later or use cached results.`);
            } else {
                throw new Error(`Failed to fetch repositories (HTTP ${response.status})`);
            }
        }
        
        const repos = await response.json();
        this.setCache(cacheKey, repos, 5 * 60 * 1000); // 5 minutes
        return repos;
    }

    async fetchAllRepos(username) {
        this.allRepos = [];
        this.currentPage = 1;
        
        let page = 1;
        let hasMore = true;
        
        try {
            while (hasMore && page <= 4) { // Limit to first 4 pages (120 repos max)
                const repos = await this.fetchUserRepos(username, page);
                if (repos.length === 0) {
                    hasMore = false;
                } else {
                    this.allRepos.push(...repos);
                    page++;
                }
            }
        } catch (error) {
            console.error('Error fetching repositories:', error);
            // If pagination fails, try to get at least the first page
            try {
                const repos = await this.fetchUserRepos(username, 1);
                this.allRepos = repos;
            } catch (fallbackError) {
                console.error('Fallback also failed:', fallbackError);
                throw new Error('Failed to fetch repositories');
            }
        }
        
        return this.allRepos;
    }

    // Caching methods
    getFromCache(key) {
        const cached = this.cache.get(key);
        if (cached && Date.now() < cached.expiry) {
            return cached.data;
        }
        return null;
    }

    setCache(key, data, ttl) {
        this.cache.set(key, {
            data,
            expiry: Date.now() + ttl
        });
    }

    // Search history methods
    addToSearchHistory(username) {
        if (!this.searchHistory.includes(username)) {
            this.searchHistory.unshift(username);
            this.searchHistory = this.searchHistory.slice(0, 10); // Keep last 10 searches
            localStorage.setItem('searchHistory', JSON.stringify(this.searchHistory));
            this.loadSearchHistory();
        }
    }

    loadSearchHistory() {
        const historyContainer = document.getElementById('searchHistory');
        if (historyContainer) {
            historyContainer.innerHTML = '<h4>Recent Searches</h4>';
            const historyList = document.createElement('div');
            historyList.className = 'history-list';
            
            this.searchHistory.forEach(username => {
                const item = document.createElement('div');
                item.className = 'history-item';
                const isCached = this.getFromCache(`profile_${username}`);
                const cacheIndicator = isCached ? ' 📋' : '';
                
                const usernameSpan = document.createElement('span');
                usernameSpan.className = 'history-username';
                usernameSpan.textContent = username + cacheIndicator;
                usernameSpan.addEventListener('click', () => {
                    this.searchByUsername(username);
                });
                
                const removeBtn = document.createElement('button');
                removeBtn.className = 'remove-btn';
                removeBtn.textContent = '×';
                removeBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.removeFromHistory(username);
                });
                
                item.appendChild(usernameSpan);
                item.appendChild(removeBtn);
                historyList.appendChild(item);
            });
            
            historyContainer.appendChild(historyList);
        }
    }

    removeFromHistory(username) {
        this.searchHistory = this.searchHistory.filter(u => u !== username);
        localStorage.setItem('searchHistory', JSON.stringify(this.searchHistory));
        this.loadSearchHistory();
    }

    searchByUsername(username) {
        document.getElementById('usernameInput').value = username;
        this.searchProfile();
    }

    // Autocomplete methods
    showAutocomplete(query) {
        const dropdown = document.getElementById('autocompleteDropdown');
        if (!dropdown) return;

        const suggestions = this.getAutocompleteSuggestions(query);
        
        if (suggestions.length === 0) {
            this.hideAutocomplete();
            return;
        }

        dropdown.innerHTML = '';
        this.autocompleteIndex = -1;

        suggestions.forEach((suggestion, index) => {
            const item = document.createElement('div');
            item.className = 'autocomplete-item';
            item.innerHTML = `
                <span class="autocomplete-item-text">${suggestion.text}</span>
                <span class="autocomplete-item-type ${suggestion.type}">${suggestion.label}</span>
            `;
            
            item.addEventListener('click', () => {
                this.selectAutocomplete(suggestion.text);
            });
            
            item.addEventListener('mouseenter', () => {
                this.setAutocompleteIndex(index);
            });
            
            dropdown.appendChild(item);
        });

        dropdown.classList.remove('hidden');
    }

    hideAutocomplete() {
        const dropdown = document.getElementById('autocompleteDropdown');
        if (dropdown) {
            dropdown.classList.add('hidden');
            dropdown.innerHTML = '';
        }
        this.autocompleteIndex = -1;
    }

    getAutocompleteSuggestions(query) {
        const suggestions = [];
        const lowerQuery = query.toLowerCase();

        // Add matching search history
        this.searchHistory
            .filter(username => username.toLowerCase().includes(lowerQuery))
            .slice(0, 3)
            .forEach(username => {
                suggestions.push({
                    text: username,
                    type: 'history',
                    label: 'Recent'
                });
            });

        // Add matching favorites
        this.favorites
            .filter(username => username.toLowerCase().includes(lowerQuery))
            .slice(0, 2)
            .forEach(username => {
                if (!suggestions.find(s => s.text === username)) {
                    suggestions.push({
                        text: username,
                        type: 'favorite',
                        label: 'Favorite'
                    });
                }
            });

        return suggestions;
    }

    navigateAutocomplete(direction) {
        const dropdown = document.getElementById('autocompleteDropdown');
        const items = dropdown.querySelectorAll('.autocomplete-item');
        
        if (items.length === 0) return;

        // Remove previous selection
        if (this.autocompleteIndex >= 0) {
            items[this.autocompleteIndex].classList.remove('selected');
        }

        // Calculate new index
        this.autocompleteIndex += direction;
        if (this.autocompleteIndex < 0) this.autocompleteIndex = items.length - 1;
        if (this.autocompleteIndex >= items.length) this.autocompleteIndex = 0;

        // Apply new selection
        items[this.autocompleteIndex].classList.add('selected');
        
        // Update input value
        const selectedText = items[this.autocompleteIndex].querySelector('.autocomplete-item-text').textContent;
        document.getElementById('usernameInput').value = selectedText;
    }

    setAutocompleteIndex(index) {
        const dropdown = document.getElementById('autocompleteDropdown');
        const items = dropdown.querySelectorAll('.autocomplete-item');
        
        // Remove previous selection
        if (this.autocompleteIndex >= 0) {
            items[this.autocompleteIndex].classList.remove('selected');
        }

        this.autocompleteIndex = index;
        items[index].classList.add('selected');
    }

    selectAutocomplete(username) {
        document.getElementById('usernameInput').value = username;
        this.hideAutocomplete();
        this.searchProfile();
    }

    // Rate limit management
    updateRateLimitStatus(response) {
        const remaining = response.headers.get('X-RateLimit-Remaining');
        const reset = response.headers.get('X-RateLimit-Reset');
        const limit = response.headers.get('X-RateLimit-Limit');
        
        if (remaining && reset && limit) {
            this.rateLimitStatus = {
                remaining: parseInt(remaining),
                reset: parseInt(reset),
                limit: parseInt(limit)
            };
            
            this.displayRateLimitStatus();
            
            // Show warning if getting low
            if (this.rateLimitStatus.remaining < 10) {
                const resetTime = new Date(this.rateLimitStatus.reset * 1000);
                const waitMinutes = Math.ceil((resetTime - new Date()) / 1000 / 60);
                console.warn(`Rate limit warning: ${this.rateLimitStatus.remaining} requests left. Resets in ${waitMinutes} minutes`);
            }
        }
    }

    displayRateLimitStatus() {
        const indicator = document.getElementById('rateLimitIndicator');
        if (!indicator || !this.rateLimitStatus) return;
        
        const { remaining, limit, reset } = this.rateLimitStatus;
        const resetTime = new Date(reset * 1000);
        const waitMinutes = Math.ceil((resetTime - new Date()) / 1000 / 60);
        
        let className = 'good';
        let message = `🟢 API Usage: ${remaining}/${limit} requests available`;
        
        if (remaining < 5) {
            className = 'critical';
            message = `🔴 Critical: ${remaining}/${limit} requests left! Resets in ${waitMinutes} minutes`;
        } else if (remaining < 15) {
            className = 'warning';
            message = `🟡 Warning: ${remaining}/${limit} requests left. Resets in ${waitMinutes} minutes`;
        }
        
        indicator.className = `rate-limit-indicator ${className}`;
        indicator.textContent = message;
        indicator.classList.remove('hidden');
    }

    async checkRateLimitStatus() {
        try {
            const response = await fetch(`${this.apiBase}/rate_limit`);
            if (response.ok) {
                const data = await response.json();
                this.rateLimitStatus = data.resources.core;
                console.log('Rate limit status:', this.rateLimitStatus);
                this.displayRateLimitStatus();
            }
        } catch (error) {
            console.warn('Could not check rate limit status:', error);
        }
    }

    // Theme management
    initializeTheme() {
        const savedTheme = localStorage.getItem('theme') || 'light';
        this.setTheme(savedTheme);
        
        const themeToggle = document.getElementById('themeToggle');
        if (themeToggle) {
            themeToggle.addEventListener('click', () => this.toggleTheme());
        }
    }

    setTheme(theme) {
        document.body.setAttribute('data-theme', theme);
        localStorage.setItem('theme', theme);
        const themeToggle = document.getElementById('themeToggle');
        if (themeToggle) {
            themeToggle.textContent = theme === 'dark' ? '🌙' : '☀️';
        }
    }

    toggleTheme() {
        const currentTheme = document.body.getAttribute('data-theme') || 'light';
        const newTheme = currentTheme === 'light' ? 'dark' : 'light';
        this.setTheme(newTheme);
    }

    // Keyboard shortcuts
    initializeKeyboardShortcuts() {
        document.addEventListener('keydown', (e) => {
            // Ctrl/Cmd + K for search focus
            if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
                e.preventDefault();
                document.getElementById('usernameInput').focus();
            }
            
            // Escape to clear search
            if (e.key === 'Escape') {
                document.getElementById('usernameInput').value = '';
                this.hideResults();
            }
            
            // Ctrl/Cmd + E for export
            if ((e.ctrlKey || e.metaKey) && e.key === 'e') {
                e.preventDefault();
                this.exportProfileData();
            }
        });
    }

    async fetchUserCommits(username) {
        try {
            const reposResponse = await fetch(`${this.apiBase}/users/${username}/repos?per_page=10&sort=updated`);
            if (!reposResponse.ok) return [];
            
            const repos = await reposResponse.json();
            const commitPromises = repos.slice(0, 5).map(async (repo) => {
                try {
                    const commitsResponse = await fetch(`${this.apiBase}/repos/${username}/${repo.name}/commits?per_page=20`);
                    if (!commitsResponse.ok) return [];
                    return await commitsResponse.json();
                } catch {
                    return [];
                }
            });

            const allCommits = await Promise.all(commitPromises);
            return allCommits.flat();
        } catch {
            return [];
        }
    }

    displayProfile(profile) {
        document.getElementById('avatar').src = profile.avatar_url;
        document.getElementById('name').textContent = profile.name || profile.login;
        document.getElementById('username').textContent = `@${profile.login}`;
        document.getElementById('bio').textContent = profile.bio || 'No bio available';
        document.getElementById('followers').textContent = this.formatNumber(profile.followers);
        document.getElementById('following').textContent = this.formatNumber(profile.following);
        document.getElementById('repos').textContent = this.formatNumber(profile.public_repos);
        document.getElementById('githubLink').href = profile.html_url;
        
        // Add favorite button
        this.updateFavoriteButton(profile.login);
    }

    updateFavoriteButton(username) {
        const favoriteBtn = document.getElementById('favoriteBtn');
        if (favoriteBtn) {
            const isFavorite = this.favorites.includes(username);
            favoriteBtn.textContent = isFavorite ? '❤️' : '🤍';
            favoriteBtn.onclick = () => this.toggleFavorite(username);
        }
    }

    toggleFavorite(username) {
        const index = this.favorites.indexOf(username);
        if (index > -1) {
            this.favorites.splice(index, 1);
        } else {
            this.favorites.push(username);
        }
        localStorage.setItem('favorites', JSON.stringify(this.favorites));
        this.updateFavoriteButton(username);
    }

    displayRepositoryList(repos) {
        const reposContainer = document.getElementById('repositoryList');
        if (!reposContainer) return;
        
        reposContainer.innerHTML = '<h3>Repositories</h3>';
        const reposGrid = document.createElement('div');
        reposGrid.className = 'repos-grid';
        
        repos.slice(0, 12).forEach(repo => {
            const repoCard = document.createElement('div');
            repoCard.className = 'repo-card';
            repoCard.innerHTML = `
                <h4><a href="${repo.html_url}" target="_blank">${repo.name}</a></h4>
                <p>${repo.description || 'No description'}</p>
                <div class="repo-stats">
                    <span>⭐ ${repo.stargazers_count}</span>
                    <span>🍴 ${repo.forks_count}</span>
                    <span>👁️ ${repo.watchers_count}</span>
                </div>
                ${repo.language ? `<div class="repo-language">🔷 ${repo.language}</div>` : ''}
            `;
            reposGrid.appendChild(repoCard);
        });
        
        reposContainer.appendChild(reposGrid);
        
        if (repos.length > 12) {
            const loadMoreBtn = document.createElement('button');
            loadMoreBtn.textContent = `Load More (${repos.length - 12} remaining)`;
            loadMoreBtn.className = 'load-more-btn';
            loadMoreBtn.onclick = () => this.loadMoreRepos();
            reposContainer.appendChild(loadMoreBtn);
        }
    }

    displayRepositoryTopics(repos) {
        const topicsContainer = document.getElementById('topicsContainer');
        if (!topicsContainer) return;
        
        const allTopics = new Set();
        repos.forEach(repo => {
            if (repo.topics) {
                repo.topics.forEach(topic => allTopics.add(topic));
            }
        });
        
        if (allTopics.size > 0) {
            topicsContainer.innerHTML = '<h3>Topics</h3>';
            const topicsList = document.createElement('div');
            topicsList.className = 'topics-list';
            
            Array.from(allTopics).slice(0, 20).forEach(topic => {
                const topicTag = document.createElement('span');
                topicTag.className = 'topic-tag';
                topicTag.textContent = topic;
                topicsList.appendChild(topicTag);
            });
            
            topicsContainer.appendChild(topicsList);
        }
    }

    loadMoreRepos() {
        // Implementation for loading more repositories
        const reposGrid = document.querySelector('.repos-grid');
        const currentRepos = reposGrid.children.length;
        const remainingRepos = this.allRepos.slice(currentRepos, currentRepos + 12);
        
        remainingRepos.forEach(repo => {
            const repoCard = document.createElement('div');
            repoCard.className = 'repo-card';
            repoCard.innerHTML = `
                <h4><a href="${repo.html_url}" target="_blank">${repo.name}</a></h4>
                <p>${repo.description || 'No description'}</p>
                <div class="repo-stats">
                    <span>⭐ ${repo.stargazers_count}</span>
                    <span>🍴 ${repo.forks_count}</span>
                    <span>👁️ ${repo.watchers_count}</span>
                </div>
                ${repo.language ? `<div class="repo-language">🔷 ${repo.language}</div>` : ''}
            `;
            reposGrid.appendChild(repoCard);
        });
        
        const loadMoreBtn = document.querySelector('.load-more-btn');
        const newRemaining = this.allRepos.length - (currentRepos + remainingRepos.length);
        if (newRemaining > 0) {
            loadMoreBtn.textContent = `Load More (${newRemaining} remaining)`;
        } else {
            loadMoreBtn.remove();
        }
    }

    async createLanguageChart(repos) {
        const ctx = document.getElementById('languageChart').getContext('2d');
        
        if (this.languageChart) {
            this.languageChart.destroy();
        }

        if (!repos || repos.length === 0) {
            this.languageChart = new Chart(ctx, {
                type: 'doughnut',
                data: {
                    labels: ['No repositories'],
                    datasets: [{
                        data: [1],
                        backgroundColor: ['#e0e0e0'],
                        borderWidth: 2,
                        borderColor: '#fff'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: true,
                    plugins: {
                        legend: {
                            position: 'bottom',
                            labels: {
                                padding: 15,
                                font: {
                                    size: 12
                                }
                            }
                        }
                    }
                }
            });
            return;
        }

        const languageData = this.processLanguageData(repos);

        this.languageChart = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: languageData.labels,
                datasets: [{
                    data: languageData.data,
                    backgroundColor: [
                        '#FF6384',
                        '#36A2EB',
                        '#FFCE56',
                        '#4BC0C0',
                        '#9966FF',
                        '#FF9F40',
                        '#FF6384',
                        '#C9CBCF',
                        '#4BC0C0',
                        '#FF9F40'
                    ],
                    borderWidth: 2,
                    borderColor: '#fff'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: true,
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: {
                            padding: 15,
                            font: {
                                size: 12
                            }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                const label = context.label || '';
                                const value = context.parsed || 0;
                                const total = context.dataset.data.reduce((a, b) => a + b, 0);
                                const percentage = ((value / total) * 100).toFixed(1);
                                return `${label}: ${value} repos (${percentage}%)`;
                            }
                        }
                    }
                }
            }
        });
    }

    async createCommitChart(commits) {
        const ctx = document.getElementById('commitChart').getContext('2d');
        
        if (this.commitChart) {
            this.commitChart.destroy();
        }

        const commitData = this.processCommitData(commits);

        this.commitChart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: commitData.labels,
                datasets: [{
                    label: 'Commits',
                    data: commitData.data,
                    borderColor: '#667eea',
                    backgroundColor: 'rgba(102, 126, 234, 0.1)',
                    borderWidth: 2,
                    fill: true,
                    tension: 0.4,
                    pointBackgroundColor: '#667eea',
                    pointBorderColor: '#fff',
                    pointBorderWidth: 2,
                    pointRadius: 4,
                    pointHoverRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: true,
                plugins: {
                    legend: {
                        display: false
                    },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                return `Commits: ${context.parsed.y}`;
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: {
                            stepSize: 1,
                            callback: function(value) {
                                if (Math.floor(value) === value) {
                                    return value;
                                }
                            }
                        },
                        grid: {
                            color: 'rgba(0, 0, 0, 0.05)'
                        }
                    },
                    x: {
                        grid: {
                            display: false
                        }
                    }
                }
            }
        });
    }

    processLanguageData(repos) {
        const languageCount = {};
        
        repos.forEach(repo => {
            if (repo.language) {
                languageCount[repo.language] = (languageCount[repo.language] || 0) + 1;
            }
        });

        const sortedLanguages = Object.entries(languageCount)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10);

        return {
            labels: sortedLanguages.map(([lang]) => lang),
            data: sortedLanguages.map(([, count]) => count)
        };
    }

    processCommitData(commits) {
        if (!commits.length) {
            return {
                labels: ['No data'],
                data: [0]
            };
        }

        const commitsByDate = {};
        
        commits.forEach(commit => {
            const date = new Date(commit.commit.author.date).toLocaleDateString();
            commitsByDate[date] = (commitsByDate[date] || 0) + 1;
        });

        const sortedDates = Object.entries(commitsByDate)
            .sort((a, b) => new Date(a[0]) - new Date(b[0]))
            .slice(-30);

        return {
            labels: sortedDates.map(([date]) => date),
            data: sortedDates.map(([, count]) => count)
        };
    }

    formatNumber(num) {
        if (num >= 1000000) {
            return (num / 1000000).toFixed(1) + 'M';
        } else if (num >= 1000) {
            return (num / 1000).toFixed(1) + 'K';
        }
        return num.toString();
    }

    showLoading(show) {
        const loadingIndicator = document.getElementById('loadingIndicator');
        if (show) {
            loadingIndicator.classList.remove('hidden');
        } else {
            loadingIndicator.classList.add('hidden');
        }
    }

    showError(message, type = 'error') {
        const errorElement = document.getElementById('errorMessage');
        errorElement.innerHTML = message;
        
        // Different styling for different message types
        if (type === 'info') {
            errorElement.style.background = '#2196f3';
        } else if (message.includes('rate limit')) {
            errorElement.style.background = '#ff9800';
            errorElement.innerHTML += '<br><small>💡 Tip: Click on users with 📋 in search history to view cached results instantly!</small>';
        } else {
            errorElement.style.background = '#f44336';
        }
        
        errorElement.classList.remove('hidden');
        
        // Auto-hide info messages after 5 seconds
        if (type === 'info') {
            setTimeout(() => {
                errorElement.classList.add('hidden');
            }, 5000);
        }
    }

    hideError() {
        const errorElement = document.getElementById('errorMessage');
        errorElement.classList.add('hidden');
    }

    showResults() {
        document.getElementById('profileSection').classList.remove('hidden');
        document.getElementById('chartsSection').classList.remove('hidden');
        document.getElementById('repositoryList').classList.remove('hidden');
        document.getElementById('topicsContainer').classList.remove('hidden');
    }

    hideResults() {
        document.getElementById('profileSection').classList.add('hidden');
        document.getElementById('chartsSection').classList.add('hidden');
    }

    async createContributionGraph(commits) {
        const contributionData = this.processContributionData(commits);
        const ctx = document.getElementById('contributionChart');
        
        if (!ctx) return;
        
        if (this.contributionChart) {
            this.contributionChart.destroy();
        }

        this.contributionChart = new Chart(ctx.getContext('2d'), {
            type: 'bar',
            data: {
                labels: contributionData.labels,
                datasets: [{
                    data: contributionData.data,
                    backgroundColor: contributionData.colors,
                    borderWidth: 1,
                    borderColor: '#ddd',
                    borderRadius: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: false
                    },
                    tooltip: {
                        callbacks: {
                            title: function(context) {
                                return `Date: ${context[0].label}`;
                            },
                            label: function(context) {
                                return `Commits: ${context.parsed.y}`;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        display: false
                    },
                    y: {
                        display: false,
                        beginAtZero: true
                    }
                }
            }
        });
    }

    processContributionData(commits) {
        const contributions = {};
        const today = new Date();
        const oneYearAgo = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
        
        // Initialize all dates with 0 commits
        for (let d = new Date(oneYearAgo); d <= today; d.setDate(d.getDate() + 1)) {
            contributions[new Date(d).toLocaleDateString()] = 0;
        }
        
        // Count commits per date
        commits.forEach(commit => {
            const date = new Date(commit.commit.author.date).toLocaleDateString();
            if (contributions.hasOwnProperty(date)) {
                contributions[date]++;
            }
        });
        
        const labels = Object.keys(contributions);
        const data = Object.values(contributions);
        const colors = data.map(count => {
            if (count === 0) return '#ebedf0';
            if (count <= 3) return '#c6e48b';
            if (count <= 6) return '#7bc96f';
            if (count <= 9) return '#239a3b';
            return '#196127';
        });
        
        return { labels, data, colors };
    }

    exportProfileData() {
        const username = document.getElementById('username').textContent.replace('@', '');
        const profileData = {
            username,
            name: document.getElementById('name').textContent,
            bio: document.getElementById('bio').textContent,
            followers: document.getElementById('followers').textContent,
            following: document.getElementById('following').textContent,
            repos: document.getElementById('repos').textContent,
            repositories: this.allRepos.map(repo => ({
                name: repo.name,
                description: repo.description,
                language: repo.language,
                stars: repo.stargazers_count,
                forks: repo.forks_count,
                topics: repo.topics || []
            })),
            exportDate: new Date().toISOString()
        };
        
        // Create CSV
        const csv = this.convertToCSV(profileData);
        this.downloadFile(csv, `${username}_github_profile.csv`, 'text/csv');
        
        // Create JSON
        const json = JSON.stringify(profileData, null, 2);
        this.downloadFile(json, `${username}_github_profile.json`, 'application/json');
    }

    convertToCSV(data) {
        const headers = ['Username', 'Name', 'Bio', 'Followers', 'Following', 'Repositories', 'Repo Name', 'Description', 'Language', 'Stars', 'Forks', 'Topics'];
        const rows = [];
        
        data.repositories.forEach(repo => {
            rows.push([
                data.username,
                data.name,
                data.bio,
                data.followers,
                data.following,
                data.repos,
                repo.name,
                repo.description,
                repo.language,
                repo.stars,
                repo.forks,
                repo.topics.join('; ')
            ]);
        });
        
        return [headers, ...rows].map(row => row.map(cell => `"${cell}"`).join(',')).join('\n');
    }

    downloadFile(content, filename, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    if (typeof Chart === 'undefined') {
        console.error('Chart.js is not loaded');
        const errorElement = document.getElementById('errorMessage');
        if (errorElement) {
            errorElement.textContent = 'Chart.js library failed to load. Please refresh the page.';
            errorElement.classList.remove('hidden');
        }
        return;
    }
    
    window.app = new GitHubProfileFinder();
});
